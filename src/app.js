/* ==========================================================================
   时隙卡册 · application
   Backend-only: served by the local backend, characters live in the shared SQLite
   database and the official skill and item catalogs come from /api/v1.
   ========================================================================== */
(() => {
  'use strict';

  const REF = window.TIME_SPACE_REFERENCE;
  const UI_COPY = window.SHIXI_UI_COPY || {};
  const APP_ID = 'shixi-codex';
  // localStorage only remembers which character was last selected (a UI preference).
  // Character data itself is always read from and written to the backend.
  const SERVER_ACTIVE_KEY = 'shixi-codex:server-active-id';
  const BASELINE_NAME = REF.baseline || '全时空领域空白角色卡正式版1.3.0.xlsx';
  const API_BASE = '/api/v1';
  const RUNTIME = { ready: false, lastSavedAt: Date.now() };
  const isNativeLocal = () => window.SHIXI_RUNTIME_MODE === 'android';
  const officialLibrary = { loaded: false, loading: false, error: null, items: [], meta: null };
  const officialItemLibrary = { loaded: false, loading: false, error: null, items: [], meta: null };
  const SKILL_SCHEMA = (window.SHIXI_SKILL_SCHEMA && Array.isArray(window.SHIXI_SKILL_SCHEMA.professions)) ? window.SHIXI_SKILL_SCHEMA : { schemaVersion: 1, professions: [] };
  const SKILL_PROFESSIONS = SKILL_SCHEMA.professions;
  const SKILL_PROFESSION_BY_CODE = Object.fromEntries(SKILL_PROFESSIONS.map(profession => [profession.code, profession]));
  const SKILL_MECHANICS = (SKILL_SCHEMA && SKILL_SCHEMA.mechanics) || {};
  const MAGIC_BASES = Array.isArray(SKILL_MECHANICS.magicBases) ? SKILL_MECHANICS.magicBases : [];
  const MAGIC_BASE_BY_CODE = Object.fromEntries(MAGIC_BASES.map(base => [base.code, base]));
  const TERMINAL_MECH = SKILL_MECHANICS.terminal || { minLevel: 2, defaultSlots: 4 };
  const MAGIC_TOOLS = window.SHIXI_MAGIC_TOOLS || {};
  const FORMULA = window.SHIXI_FORMULA;
  const SKILL_TOOLS = window.SHIXI_SKILL_TOOLS || {};
  const DICE_TOOLS = window.SHIXI_DICE_TOOLS || {};
  const LINKAGE_TOOLS = window.SHIXI_LINKAGE_TOOLS || {};
  const ITEM_TOOLS = window.SHIXI_ITEM_TOOLS;
  const XLSX_IMPORT = window.SHIXI_XLSX_IMPORT || {};
  const MARKER_ENHANCEMENT_KINDS = Array.isArray(MAGIC_TOOLS.ENHANCEMENT_KINDS) ? MAGIC_TOOLS.ENHANCEMENT_KINDS : ['tag', 'spell', 'casting'];
  const MARKER_ENHANCEMENT_LABELS = MAGIC_TOOLS.ENHANCEMENT_LABELS || { grant: '给魔法的效果', feature: '加强特定特征的法术', casting: '影响施法本身的效果' };
  const MAGE_FIELD_KEYS = Array.isArray(MAGIC_TOOLS.MAGE_FIELD_KEYS) ? MAGIC_TOOLS.MAGE_FIELD_KEYS : ['特征', '施法时间', '施法距离', '其他条件', '释放难度', '持续时间', '效果', '相关法术&备注'];
  const COST_UNITS = ['精神力', '魂力', '生命值', '生命', '力量', '敏捷', '体质', '智力', '气质', '意志', '感知'];
  const ATTR_COST_UNITS = { 力量: 'strength', 敏捷: 'agility', 体质: 'constitution', 智力: 'intelligence', 气质: 'temperament', 意志: 'willpower', 感知: 'perception' };
  const SPIRIT_COST_UNITS = new Set(['精神力', '魂力']);
  const LIFE_COST_UNITS = new Set(['生命值', '生命']);

  const ATTR_DEFS = [
    { key: 'strength', label: '力量' },
    { key: 'agility', label: '敏捷' },
    { key: 'constitution', label: '体质' },
    { key: 'intelligence', label: '智力' },
    { key: 'temperament', label: '气质' },
    { key: 'willpower', label: '意志' },
    { key: 'perception', label: '感知' },
  ];
  const ATTR_LABEL = Object.fromEntries(ATTR_DEFS.map(d => [d.key, d.label]));
  const ATTR_BY_KEY = Object.fromEntries(ATTR_DEFS.map(d => [d.key, d]));
  const ALL_ATTR_KEYS = ATTR_DEFS.map(d => d.key);
  // 升级成长：每级七项基础属性按 `all` 自动提升；`fixed` 为额外固定项；`choice` 为每级待玩家选择的一项。
  const TALENT_GROWTH_RULES = {
    武者: { all: 1, fixed: {}, choice: { amount: 1, options: ['strength', 'agility', 'constitution'] } },
    异能者: { all: 1, fixed: {}, choice: { amount: 1, options: ['intelligence', 'willpower', 'temperament'] } },
    魔法师: { all: 1, fixed: { intelligence: 1 } },
    科技战士: { all: 1, fixed: { intelligence: 1 } },
    契约人: { all: 1, fixed: { temperament: 1 } },
    秘器师: { all: 1, fixed: { willpower: 1 } },
    传承人: { all: 1, fixed: { constitution: 1 } },
    超级使用者: { all: 2, fixed: {}, choice: { amount: 1, options: ALL_ATTR_KEYS } },
  };
  /** 职业学识增长：每升一级触发一次；single=选一项知识，super=三步流程。 */
  const CLASS_KNOWLEDGE_GROWTH_RULES = {
    武者: { profGain: 30, mode: 'single' },
    异能者: { profGain: 30, mode: 'single' },
    魔法师: { profGain: 50, mode: 'single' },
    科技战士: { profGain: 50, mode: 'single' },
    契约人: { profGain: 40, mode: 'single' },
    秘器师: { profGain: 40, mode: 'single' },
    传承人: { profGain: 30, mode: 'single' },
    超级使用者: { profGain: 50, mode: 'super' },
  };
  /** 属性提升里程碑：达到该职业等级的节点时，可额外分配两项属性提升。 */
  const ATTR_BOOST_SCHEDULE = Object.freeze({
    武者: [{ level: 6, bonus: 2 }, { level: 12, bonus: 5 }],
    异能者: [{ level: 6, bonus: 2 }, { level: 12, bonus: 5 }],
    魔法师: [{ level: 4, bonus: 2 }, { level: 7, bonus: 2 }, { level: 12, bonus: 5 }],
    科技战士: [{ level: 1, bonus: 2 }, { level: 6, bonus: 5 }, { level: 11, bonus: 10 }],
    契约人: [{ level: 4, bonus: 2 }, { level: 8, bonus: 2 }, { level: 12, bonus: 5 }],
    秘器师: [{ level: 4, bonus: 2 }, { level: 6, bonus: 2 }, { level: 12, bonus: 5 }],
    传承人: Array.from({ length: 13 }, (_, index) => ({ level: index + 2, bonus: 2 })),
    超级使用者: [],
  });
  /** 职业自动被动：明劲（武者）与修行（异能者）。 */
  const CLASS_PASSIVE_GROWTH = Object.freeze({
    武者: {
      name: '明劲',
      attrs: ['strength', 'agility', 'constitution'],
      specials: [{ key: 'armor', label: '护甲' }, { key: 'db_all', label: '全能增伤' }],
    },
    异能者: {
      name: '修行',
      attrs: ['intelligence', 'willpower', 'temperament'],
      specials: [{ key: 'dr_all', label: '全能减伤' }, { key: 'db_mental', label: '精神增伤' }],
    },
  });
  const FAREWELL_LEVEL = 5;
  const FAREWELL_BONUS = 20;
  const DAMAGE_TYPES = [
    { key: 'all', label: '全能' },
    { key: 'physical', label: '物理' },
    { key: 'energy', label: '能量' },
    { key: 'magic', label: '魔法' },
    { key: 'science', label: '科学' },
    { key: 'mental', label: '精神' },
  ];
  const SPECIAL_MINOR = [
    { key: 'armor', label: '护甲', icon: 'shield' },
    { key: 'resistance', label: '抗性', icon: 'spark' },
    { key: 'hit', label: '命中', icon: 'target' },
  ];
  const SPECIAL_BY_KEY = {};
  SPECIAL_MINOR.forEach(d => { SPECIAL_BY_KEY[d.key] = { ...d, kind: 'minor' }; });
  DAMAGE_TYPES.forEach(t => {
    SPECIAL_BY_KEY['dr_' + t.key] = { key: 'dr_' + t.key, label: t.label + '减伤', short: t.label, icon: 'shield', kind: 'dr', type: t.key };
    SPECIAL_BY_KEY['db_' + t.key] = { key: 'db_' + t.key, label: t.label + '增伤', short: t.label, icon: 'target', kind: 'db', type: t.key };
  });
  const SPECIAL_KEYS = Object.keys(SPECIAL_BY_KEY);

  const RESOURCE_DEFS = [
    { id: 'coin', name: '时空币', icon: 'coin' },
    { id: 'inspiration', name: '灵感', icon: 'spark' },
    { id: 'contacts', name: '人脉', icon: 'relations' },
    { id: 'grudge', name: '怨缠', icon: 'heart' },
    { id: 'wonder', name: '奇遇', icon: 'star' },
    { id: 'clue', name: '线索', icon: 'search' },
    { id: 'renown', name: '声望', icon: 'flag' },
    { id: 'custom1', name: '自定义资源1', icon: 'bookmark', custom: true },
    { id: 'custom2', name: '自定义资源2', icon: 'bookmark', custom: true },
    { id: 'custom3', name: '自定义资源3', icon: 'bookmark', custom: true },
  ];

  const ROUTES = {
    overview: uiLabel('UI-NAV-OVERVIEW', '概览'),
    profile: uiLabel('UI-NAV-PROFILE', '基础档案'),
    attributes: uiLabel('UI-NAV-ATTRIBUTES', '属性成长'),
    skills: uiLabel('UI-NAV-SKILLS', '技能列表'),
    library: uiLabel('UI-NAV-LIBRARY', '官方技能库'),
    items: uiLabel('UI-NAV-ITEMS', '官方物品库'),
    workshop: uiLabel('UI-NAV-WORKSHOP', '创意工坊'),
    roster: uiLabel('UI-NAV-ROSTER', '角色一览'),
    traits: uiLabel('UI-NAV-TRAITS', '特性能力'),
    inventory: uiLabel('UI-NAV-INVENTORY', '行囊账本'),
    relations: uiLabel('UI-NAV-RELATIONS', '人际关系'),
  };

  const CLASS_BY_NAME = Object.fromEntries(REF.classes.map(c => [c.name, c]));
  const ORIGIN_BY_NAME = Object.fromEntries(REF.origins.map(o => [o.name, o]));
  const FEATURE_BY_ID = {};
  Object.values(REF.featureGroups || {}).forEach(list => list.forEach(f => { FEATURE_BY_ID[f.id] = f; }));
  const ORIGIN_FEATURE_BY_ID = {};
  Object.values(REF.originFeatures || {}).forEach(list => list.forEach(f => { ORIGIN_FEATURE_BY_ID[f.id] = f; }));

  // ------------------------------------------------------------------------
  // Small utilities
  // ------------------------------------------------------------------------

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  let uidSeq = 0;

  function uid(prefix = 'id') {
    uidSeq += 1;
    return prefix + '_' + Date.now().toString(36) + '_' + uidSeq.toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function esc(value) {
    return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  // Approved interface copy lives in src/copy/*.md and is embedded by build.mjs.
  function uiCopy(id, index = 0, vars = {}) {
    const block = (UI_COPY[id] || [])[index];
    if (block === undefined) return '';
    return String(block).replace(/\{([^{}\n]+)\}/g, (whole, name) =>
      Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole);
  }

  function uiLabel(id, fallback = '', vars = {}) {
    if (!Object.prototype.hasOwnProperty.call(UI_COPY, id)) return fallback;
    return uiCopy(id, 0, vars);
  }

  function applyStaticCopy() {
    document.title = uiLabel('UI-APP-TITLE', document.title);
    $$('[data-copy]').forEach(node => { node.textContent = uiLabel(node.dataset.copy, node.textContent); });
    $$('[data-copy-title]').forEach(node => { node.title = uiLabel(node.dataset.copyTitle, node.title); });
    $$('[data-copy-aria]').forEach(node => { node.setAttribute('aria-label', uiLabel(node.dataset.copyAria, node.getAttribute('aria-label') || '')); });
  }

  function copyLine(id, line = 0) {
    return uiCopy(id).split('\n')[line] || '';
  }

  function helpDetails(id, { index = 0, className = '', label = '?', title = '查看说明', vars = {} } = {}) {
    const value = uiCopy(id, index, vars);
    if (!value) return '';
    return `<details class="ui-help ${className}"><summary aria-label="${esc(title)}" title="${esc(title)}">${esc(label)}</summary><div class="ui-help-panel">${esc(value).replace(/\n/g, '<br>')}</div></details>`;
  }

  /**
   * Help bubbles are shown in one floating panel attached to <body>: cards,
   * detail panels, dialogs and the page entrance animation all clip or offset
   * descendants, so positioning inside the <details> cannot be trusted.
   */
  let floatingHelpOwner = null;
  function floatingHelpPanel(details) {
    // A modal dialog lives in the top layer; its bubbles must mount inside it to stay above the dialog.
    const host = details && details.closest ? (details.closest('dialog') || document.body) : document.body;
    let el = document.getElementById('uiHelpFloating');
    if (!el) {
      el = document.createElement('div');
      el.id = 'uiHelpFloating';
      el.className = 'ui-help-panel ui-help-floating';
      el.setAttribute('role', 'tooltip');
    }
    if (el.parentElement !== host) host.appendChild(el);
    return el;
  }
  function hideFloatingHelp() {
    const el = document.getElementById('uiHelpFloating');
    if (el) el.remove();
    floatingHelpOwner = null;
  }
  function positionHelpPanel(details) {
    if (!details || !details.open) { if (!floatingHelpOwner || !floatingHelpOwner.open) hideFloatingHelp(); return; }
    const summary = details.querySelector(':scope > summary');
    const source = details.querySelector(':scope > .ui-help-panel');
    if (!summary || !source) return;
    const panel = floatingHelpPanel(details);
    if (floatingHelpOwner !== details || panel.innerHTML !== source.innerHTML) {
      panel.innerHTML = source.innerHTML;
      floatingHelpOwner = details;
    }
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = window.innerHeight;
    const classList = details.classList;
    const desiredWidth = classList.contains('ui-help-page') ? 520 : classList.contains('class-core-help') ? 480 : 430;
    panel.style.width = Math.min(desiredWidth, vw - 16) + 'px';
    panel.style.left = '0px';
    panel.style.top = '0px';
    const rect = summary.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const margin = 8;
    const gap = 7;
    const maxLeft = Math.max(margin, vw - margin - box.width);
    let left = rect.left + rect.width / 2 - box.width / 2;
    left = Math.max(margin, Math.min(left, maxLeft));
    let top = rect.bottom + gap;
    if (top + box.height > vh - margin) {
      const above = rect.top - gap - box.height;
      top = above >= margin ? above : Math.max(margin, vh - margin - box.height);
    }
    panel.style.left = Math.round(left) + 'px';
    panel.style.top = Math.round(top) + 'px';
  }

  function num(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (value === null || value === undefined || value === '') return 0;
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function round(n) {
    const r = Math.round((num(n) + Number.EPSILON) * 100) / 100;
    return Object.is(r, -0) ? 0 : r;
  }

  const NUMBER_FORMAT = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 });
  function fmt(value) {
    return NUMBER_FORMAT.format(round(value));
  }

  function inputNum(value) {
    if (value === null || value === undefined) return '';
    return esc(value);
  }

  function parseLevel(value) {
    if (value === null || value === undefined || value === '') return 0;
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  function growthLevelOf(value) {
    return Math.max(0, Math.floor(parseLevel(value)));
  }

  function normalizeBoostEntry(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
    const level = Number(entry.level);
    if (!Number.isInteger(level) || level < 1) return null;
    const bonus = Number(entry.bonus);
    if (!Number.isFinite(bonus)) return null;
    if (!Array.isArray(entry.attrs) || entry.attrs.length !== 2) return null;
    const [a1, a2] = entry.attrs;
    if (typeof a1 !== 'string' || typeof a2 !== 'string' || a1 === a2) return null;
    if (!ATTR_LABEL[a1] || !ATTR_LABEL[a2]) return null;
    const snapRaw = entry.snapshot;
    if (!snapRaw || typeof snapRaw !== 'object' || Array.isArray(snapRaw)) return null;
    const snapshot = {};
    for (const key of ALL_ATTR_KEYS) {
      const value = snapRaw[key];
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      snapshot[key] = value;
    }
    return { level, bonus, attrs: [a1, a2], snapshot };
  }

  /** 升级自动成长记账状态：baseLevel 前不自动追溯，之后每升一级自动成长一次。 */
  function normalizeTalentGrowth(raw, profile = {}) {
    const currentClass = typeof profile.cls === 'string' ? profile.cls : '';
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const cls = typeof raw.cls === 'string' ? raw.cls : '';
      const rawBase = Number(raw.baseLevel);
      const baseLevel = Number.isFinite(rawBase) && rawBase >= 1 ? Math.floor(rawBase) : 1;
      const choices = [];
      if (Array.isArray(raw.choices)) {
        for (const entry of raw.choices) {
          if (!entry || typeof entry !== 'object') continue;
          const level = Number(entry.level);
          const attr = typeof entry.attr === 'string' ? entry.attr : '';
          if (!Number.isInteger(level) || level < 1 || !ATTR_LABEL[attr]) continue;
          if (choices.some(item => item.level === level)) continue;
          choices.push({ level, attr });
        }
      }
      const boosts = [];
      if (Array.isArray(raw.boosts)) {
        const seenLevels = new Set();
        for (const entry of raw.boosts) {
          const boost = normalizeBoostEntry(entry);
          if (!boost || seenLevels.has(boost.level)) continue;
          seenLevels.add(boost.level);
          boosts.push(boost);
        }
        boosts.sort((a, b) => a.level - b.level);
      }
      let farewell = null;
      if (raw.farewell && typeof raw.farewell === 'object' && !Array.isArray(raw.farewell)) {
        const attr = typeof raw.farewell.attr === 'string' ? raw.farewell.attr : '';
        if (ATTR_LABEL[attr]) farewell = { attr };
      }
      // 稀疏保存：旧形状（仅 cls/baseLevel/choices）保持不变。
      const result = { cls, baseLevel, choices };
      if (boosts.length) result.boosts = boosts;
      if (farewell) result.farewell = farewell;
      return result;
    }
    // 旧角色/旧备份首次进入新版：从当前职业与等级开始，不追溯补发过去的等级。
    return { cls: currentClass, baseLevel: Math.max(1, growthLevelOf(profile.level)), choices: [] };
  }

  /** 依据职业规则与当前等级重建只读的自动成长项；可重复执行（等级下调/改职业会收回相应自动项，手动项不动）。 */
  function reconcileTalentGrowth(c) {
    if (!c || typeof c !== 'object') return c;
    if (!c.talentGrowth || typeof c.talentGrowth !== 'object' || Array.isArray(c.talentGrowth)) {
      c.talentGrowth = normalizeTalentGrowth(null, c.profile || {});
    }
    const tracking = c.talentGrowth;
    const clsName = c.profile && typeof c.profile.cls === 'string' ? c.profile.cls : '';
    if (tracking.cls !== clsName) {
      tracking.cls = clsName;
      tracking.choices = [];
      tracking.boosts = [];
    }
    const baseLevel = Math.max(1, Math.floor(Number(tracking.baseLevel) || 1));
    tracking.baseLevel = baseLevel;
    const rule = TALENT_GROWTH_RULES[clsName] || null;
    const currentLevel = growthLevelOf(c.profile && c.profile.level);
    const topLevel = Math.max(baseLevel, currentLevel);
    const levelCount = topLevel - baseLevel;
    const options = rule && rule.choice ? rule.choice.options : [];
    const seenLevels = new Set();
    tracking.choices = (Array.isArray(tracking.choices) ? tracking.choices : []).filter(entry => {
      if (!entry || typeof entry !== 'object') return false;
      const level = Number(entry.level);
      if (!Number.isInteger(level) || level <= baseLevel || level > topLevel || seenLevels.has(level)) return false;
      if (!options.includes(entry.attr)) return false;
      seenLevels.add(level);
      return true;
    }).map(entry => ({ level: Number(entry.level), attr: entry.attr }));

    // 属性提升里程碑：仅保留当前职业、当前等级范围内且已确认的条目。
    const schedule = Array.isArray(ATTR_BOOST_SCHEDULE[clsName]) ? ATTR_BOOST_SCHEDULE[clsName] : [];
    const milestoneByLevel = new Map(schedule.map(item => [item.level, item]));
    const boosts = [];
    const seenBoostLevels = new Set();
    for (const rawBoost of (Array.isArray(tracking.boosts) ? tracking.boosts : [])) {
      const boost = normalizeBoostEntry(rawBoost);
      if (!boost) continue;
      const milestone = milestoneByLevel.get(boost.level);
      if (!milestone) continue;
      if (boost.level > topLevel) continue;
      if (boost.level === 1 ? baseLevel > 1 : boost.level <= baseLevel) continue;
      if (seenBoostLevels.has(boost.level)) continue;
      seenBoostLevels.add(boost.level);
      boosts.push({ level: boost.level, bonus: milestone.bonus, attrs: boost.attrs, snapshot: boost.snapshot });
    }
    boosts.sort((a, b) => a.level - b.level);
    if (boosts.length) tracking.boosts = boosts;
    else delete tracking.boosts;

    // 告别平凡是通用特性：转职可保留，低于 5 级移除。
    let farewell = null;
    if (tracking.farewell && typeof tracking.farewell === 'object' && !Array.isArray(tracking.farewell)) {
      const attr = typeof tracking.farewell.attr === 'string' ? tracking.farewell.attr : '';
      if (ATTR_LABEL[attr] && topLevel >= FAREWELL_LEVEL) farewell = { attr };
    }
    if (farewell) tracking.farewell = farewell;
    else delete tracking.farewell;

    if (!c.attributes || typeof c.attributes !== 'object') return c;
    for (const def of ATTR_DEFS) {
      const attr = c.attributes[def.key];
      if (!attr || typeof attr !== 'object') continue;
      if (Array.isArray(attr.talentItems)) attr.talentItems = attr.talentItems.filter(item => !(item && item.auto === true));
      if (Array.isArray(attr.extraItems)) attr.extraItems = attr.extraItems.filter(item => !(item && item.auto === true));
    }
    if (c.special && typeof c.special === 'object') {
      for (const key of SPECIAL_KEYS) {
        if (Array.isArray(c.special[key])) {
          c.special[key] = c.special[key].filter(item => !(item && item.auto === true));
        }
      }
    }

    // 1) 既有常规升级天赋自动项（基础 + 已选自选）。
    if (rule && levelCount > 0) {
      const levelRangeText = levelCount === 1 ? `Lv.${topLevel}` : `Lv.${baseLevel + 1}–Lv.${topLevel}（×${levelCount}）`;
      for (const def of ATTR_DEFS) {
        const attr = c.attributes[def.key];
        if (!attr || !Array.isArray(attr.talentItems)) continue;
        const perLevel = round((Number(rule.all) || 0) + (Number(rule.fixed && rule.fixed[def.key]) || 0));
        if (perLevel !== 0) {
          attr.talentItems.push({
            id: `auto_growth_base_${def.key}`,
            name: `升级自动成长 ${levelRangeText}`,
            value: round(perLevel * levelCount),
            fixed: false,
            auto: true,
            autoClass: clsName,
            autoPart: 'base',
            autoAttr: def.key,
            autoCount: levelCount,
            autoLevelFrom: baseLevel + 1,
            autoLevelTo: topLevel,
          });
        }
      }
      if (rule.choice) {
        for (const attrKey of rule.choice.options) {
          const chosenLevels = tracking.choices.filter(entry => entry.attr === attrKey).map(entry => entry.level).sort((a, b) => a - b);
          if (!chosenLevels.length) continue;
          const attr = c.attributes[attrKey];
          if (!attr || !Array.isArray(attr.talentItems)) continue;
          attr.talentItems.push({
            id: `auto_growth_choice_${attrKey}`,
            name: `升级自选天赋 · ${ATTR_LABEL[attrKey]} ×${chosenLevels.length}`,
            value: round((Number(rule.choice.amount) || 0) * chosenLevels.length),
            fixed: false,
            auto: true,
            autoClass: clsName,
            autoPart: 'choice',
            autoAttr: attrKey,
            autoCount: chosenLevels.length,
            autoLevels: chosenLevels,
          });
        }
      }
    }

    // 2) 已确认的属性提升里程碑。
    for (const boost of (Array.isArray(tracking.boosts) ? tracking.boosts : [])) {
      for (const def of ATTR_DEFS) {
        const attrKey = def.key;
        const attr = c.attributes[attrKey];
        if (!attr || typeof attr !== 'object') continue;
        const isChosen = boost.attrs.includes(attrKey);
        if (isChosen) {
          if (!Array.isArray(attr.talentItems)) attr.talentItems = [];
          attr.talentItems.push({
            id: `auto_boost_talent_${boost.level}_${attrKey}`,
            name: `Lv.${boost.level} 属性提升自选天赋`,
            value: boost.bonus,
            fixed: false,
            auto: true,
            autoClass: clsName,
            autoPart: 'boost_talent',
            autoAttr: attrKey,
            autoLevel: boost.level,
          });
        }
        const snap = round(Number(boost.snapshot[attrKey]) || 0);
        if (!Array.isArray(attr.extraItems)) attr.extraItems = [];
        attr.extraItems.push({
          id: `auto_boost_attr_${boost.level}_${attrKey}`,
          name: isChosen ? `Lv.${boost.level} 属性提升（含自选 +${boost.bonus}）` : `Lv.${boost.level} 属性提升`,
          value: isChosen ? round(snap * 2 + boost.bonus) : snap,
          auto: true,
          autoClass: clsName,
          autoPart: 'boost_attr',
          autoAttr: attrKey,
          autoLevel: boost.level,
        });
      }
    }

    // 3) 明劲 / 修行自动被动：新建 1 级角色立即生效；不追溯 baseLevel 高于实际等级的角色。
    const passive = CLASS_PASSIVE_GROWTH[clsName] || null;
    if (passive && currentLevel >= 1 && baseLevel <= currentLevel) {
      for (const attrKey of passive.attrs) {
        const attr = c.attributes[attrKey];
        if (!attr || typeof attr !== 'object') continue;
        if (!Array.isArray(attr.extraItems)) attr.extraItems = [];
        attr.extraItems.push({
          id: `auto_passive_${attrKey}`,
          name: `${passive.name}（${clsName} Lv.${topLevel}，+${topLevel}²）`,
          value: round(topLevel * topLevel),
          auto: true,
          autoClass: clsName,
          autoPart: 'class_passive',
          autoAttr: attrKey,
        });
      }
      if (!c.special || typeof c.special !== 'object') c.special = {};
      for (const sp of passive.specials) {
        if (!Array.isArray(c.special[sp.key])) c.special[sp.key] = [];
        c.special[sp.key].push({
          id: `auto_passive_special_${sp.key}`,
          name: `${passive.name}（${clsName} Lv.${topLevel}）`,
          value: round(topLevel),
          auto: true,
          autoClass: clsName,
          autoPart: 'class_passive',
        });
      }
    }

    // 4) 告别平凡。
    if (tracking.farewell && tracking.farewell.attr && topLevel >= FAREWELL_LEVEL) {
      const attr = c.attributes[tracking.farewell.attr];
      if (attr && typeof attr === 'object') {
        if (!Array.isArray(attr.extraItems)) attr.extraItems = [];
        attr.extraItems.push({
          id: `auto_farewell_${tracking.farewell.attr}`,
          name: '告别平凡（超凡属性 +20）',
          value: FAREWELL_BONUS,
          auto: true,
          autoPart: 'farewell',
          autoAttr: tracking.farewell.attr,
        });
      }
    }

    // 5) 告别平凡：最高属性唯一且无更早待选阻塞时自动选定并写入超凡项；并列最高留给玩家自选。
    if ((!tracking.farewell || !tracking.farewell.attr) && topLevel >= FAREWELL_LEVEL && baseLevel < FAREWELL_LEVEL
      && !farewellBlockedByEarlier(c, tracking, baseLevel, topLevel)) {
      const { highestAttrs } = highestAttributeTotals(c);
      if (highestAttrs.length === 1) {
        const attrKey = highestAttrs[0];
        tracking.farewell = { attr: attrKey };
        const attr = c.attributes && c.attributes[attrKey];
        if (attr && typeof attr === 'object') {
          if (!Array.isArray(attr.extraItems)) attr.extraItems = [];
          attr.extraItems.push({
            id: `auto_farewell_${attrKey}`,
            name: '告别平凡（超凡属性 +20）',
            value: FAREWELL_BONUS,
            auto: true,
            autoClass: clsName,
            autoPart: 'farewell',
            autoAttr: attrKey,
          });
        }
      }
    }

    if (!Array.isArray(tracking.boosts) || !tracking.boosts.length) delete tracking.boosts;
    if (!tracking.farewell || !tracking.farewell.attr) delete tracking.farewell;
    return c;
  }

  /** 当前待选择的自选天赋；没有待选返回 null。 */
  function pendingTalentGrowth(c) {
    if (!c || !c.talentGrowth) return null;
    const tracking = c.talentGrowth;
    const rule = TALENT_GROWTH_RULES[tracking.cls];
    if (!rule || !rule.choice) return null;
    const baseLevel = Math.max(1, Math.floor(Number(tracking.baseLevel) || 1));
    const topLevel = Math.max(baseLevel, growthLevelOf(c.profile && c.profile.level));
    const totalLevels = topLevel - baseLevel;
    if (totalLevels <= 0) return null;
    const chosen = new Set((Array.isArray(tracking.choices) ? tracking.choices : []).filter(entry =>
      entry && Number.isInteger(entry.level) && entry.level > baseLevel && entry.level <= topLevel && rule.choice.options.includes(entry.attr)
    ).map(entry => entry.level));
    const pending = Math.max(0, totalLevels - chosen.size);
    if (!pending) return null;
    let nextLevel = baseLevel + 1;
    while (nextLevel <= topLevel && chosen.has(nextLevel)) nextLevel += 1;
    return {
      cls: tracking.cls,
      pending,
      nextLevel: nextLevel <= topLevel ? nextLevel : null,
      totalLevels,
      options: rule.choice.options.slice(),
      amount: Number(rule.choice.amount) || 0,
    };
  }

  function trackingOf(c) {
    if (c && c.talentGrowth && typeof c.talentGrowth === 'object' && !Array.isArray(c.talentGrowth)) return c.talentGrowth;
    return normalizeTalentGrowth(null, c.profile || {});
  }

  function baseLevelOf(tracking) {
    return Math.max(1, Math.floor(Number(tracking && tracking.baseLevel) || 1));
  }

  function confirmedBoostLevels(tracking) {
    const levels = new Set();
    for (const rawBoost of (Array.isArray(tracking && tracking.boosts) ? tracking.boosts : [])) {
      const boost = normalizeBoostEntry(rawBoost);
      if (boost) levels.add(boost.level);
    }
    return levels;
  }

  /** 达到 targetLevel 且尚未计入该级属性提升自选时的七项天赋快照。 */
  function snapshotTalentsAtLevel(c, targetLevel) {
    const character = c && typeof c === 'object' ? c : {};
    const tracking = trackingOf(character);
    const clsName = character.profile && typeof character.profile.cls === 'string' && character.profile.cls
      ? character.profile.cls
      : (typeof tracking.cls === 'string' ? tracking.cls : '');
    const rule = TALENT_GROWTH_RULES[clsName] || null;
    const baseLevel = baseLevelOf(tracking);
    const target = Math.max(0, Math.floor(Number(targetLevel) || 0));
    const boosts = (Array.isArray(tracking.boosts) ? tracking.boosts : []).map(normalizeBoostEntry).filter(Boolean);
    const choices = Array.isArray(tracking.choices) ? tracking.choices : [];
    const snapshot = {};
    for (const def of ATTR_DEFS) {
      const attr = character.attributes && character.attributes[def.key];
      let total = 0;
      if (attr && Array.isArray(attr.talentItems)) {
        for (const item of attr.talentItems) {
          if (!item || item.auto === true) continue;
          total += num(item.value);
        }
      }
      if (rule && target > baseLevel) {
        const perLevel = (Number(rule.all) || 0) + (Number(rule.fixed && rule.fixed[def.key]) || 0);
        total += perLevel * (target - baseLevel);
        if (rule.choice && Array.isArray(rule.choice.options) && rule.choice.options.includes(def.key)) {
          const amount = Number(rule.choice.amount) || 0;
          for (const entry of choices) {
            if (!entry || entry.attr !== def.key) continue;
            const level = Number(entry.level);
            if (!Number.isInteger(level) || level <= baseLevel || level > target) continue;
            total += amount;
          }
        }
      }
      for (const boost of boosts) {
        if (boost.level < target && boost.attrs.includes(def.key)) total += boost.bonus;
      }
      snapshot[def.key] = round(total);
    }
    return snapshot;
  }

  /** 最早一个已触发但尚未确认的属性提升里程碑；没有时返回 null。 */
  function pendingAttrBoost(character) {
    if (!character || typeof character !== 'object') return null;
    const tracking = trackingOf(character);
    const clsName = character.profile && typeof character.profile.cls === 'string' ? character.profile.cls : '';
    const schedule = Array.isArray(ATTR_BOOST_SCHEDULE[clsName]) ? ATTR_BOOST_SCHEDULE[clsName] : [];
    if (!schedule.length) return null;
    const baseLevel = baseLevelOf(tracking);
    const topLevel = Math.max(baseLevel, growthLevelOf(character.profile && character.profile.level));
    const confirmed = confirmedBoostLevels(tracking);
    const eligible = schedule
      .filter(m => (m.level === 1 ? baseLevel <= 1 : m.level > baseLevel) && m.level <= topLevel)
      .slice()
      .sort((a, b) => a.level - b.level);
    const remaining = eligible.filter(m => !confirmed.has(m.level));
    if (!remaining.length) return null;
    const next = remaining[0];
    const choiceStatus = pendingTalentGrowth(character);
    const blockedByTalentChoice = Boolean(choiceStatus && choiceStatus.nextLevel !== null && choiceStatus.nextLevel <= next.level);
    return {
      cls: clsName,
      level: next.level,
      bonus: next.bonus,
      pending: remaining.length,
      totalMilestones: eligible.length,
      snapshot: snapshotTalentsAtLevel(character, next.level),
      blockedByTalentChoice,
    };
  }

  /** 确认当前属性提升里程碑的两项自选属性。 */
  function chooseAttrBoost(character, attrs) {
    if (!character || typeof character !== 'object') return { ok: false, reason: 'invalid_character' };
    const pending = pendingAttrBoost(character);
    if (!pending) return { ok: false, reason: 'no_pending_boost' };
    if (pending.blockedByTalentChoice) return { ok: false, reason: 'blocked_by_talent_choice' };
    if (!Array.isArray(attrs) || attrs.length !== 2) return { ok: false, reason: 'invalid_attribute' };
    const [first, second] = attrs;
    if (typeof first !== 'string' || typeof second !== 'string' || first === second) {
      return { ok: false, reason: 'invalid_attribute' };
    }
    if (!ATTR_LABEL[first] || !ATTR_LABEL[second]) return { ok: false, reason: 'invalid_attribute' };
    const tracking = character.talentGrowth && typeof character.talentGrowth === 'object' && !Array.isArray(character.talentGrowth)
      ? character.talentGrowth
      : trackingOf(character);
    if (!character.talentGrowth) character.talentGrowth = tracking;
    if (!Array.isArray(tracking.boosts)) tracking.boosts = [];
    const snapshot = { ...pending.snapshot };
    tracking.boosts.push({ level: pending.level, bonus: pending.bonus, attrs: [first, second], snapshot });
    reconcileTalentGrowth(character);
    reconcileKnowledgeGrowth(character);
    return {
      ok: true,
      level: pending.level,
      bonus: pending.bonus,
      attrs: [first, second],
      snapshot,
      pending: pendingAttrBoost(character),
    };
  }

  /** 七项基础属性的当前总值，以及并列最高（按属性表顺序）的属性键。 */
  function highestAttributeTotals(character) {
    const derived = computeCharacter(character);
    const totals = {};
    let highest = -Infinity;
    for (const def of ATTR_DEFS) {
      const total = round(num(derived && derived.attrs && derived.attrs[def.key] ? derived.attrs[def.key].total : 0));
      totals[def.key] = total;
      if (total > highest) highest = total;
    }
    const highestAttrs = ATTR_DEFS.filter(def => Math.abs(totals[def.key] - highest) < 1e-9).map(def => def.key);
    return { totals, highestAttrs };
  }

  /** 5 级【告别平凡】之前是否仍有未完成的常规自选天赋 / 属性提升（<= Lv.5 阻塞）。 */
  function farewellBlockedByEarlier(character, tracking, baseLevel, topLevel) {
    const choiceStatus = pendingTalentGrowth(character);
    if (choiceStatus && choiceStatus.nextLevel !== null && choiceStatus.nextLevel <= FAREWELL_LEVEL) return true;
    const clsName = character.profile && typeof character.profile.cls === 'string' ? character.profile.cls : '';
    const schedule = Array.isArray(ATTR_BOOST_SCHEDULE[clsName]) ? ATTR_BOOST_SCHEDULE[clsName] : [];
    const confirmed = confirmedBoostLevels(tracking);
    for (const milestone of schedule) {
      if (milestone.level > FAREWELL_LEVEL) continue;
      const triggered = (milestone.level === 1 ? baseLevel <= 1 : milestone.level > baseLevel) && milestone.level <= topLevel;
      if (triggered && !confirmed.has(milestone.level)) return true;
    }
    return false;
  }

  /** 当前可选的告别平凡（5 级超凡属性）；唯一最高且无阻塞时自动生效并返回 null，仅并列最高或被前置阻塞时返回待选对象。 */
  function pendingFarewell(character) {
    if (!character || typeof character !== 'object') return null;
    const tracking = trackingOf(character);
    const baseLevel = baseLevelOf(tracking);
    const topLevel = Math.max(baseLevel, growthLevelOf(character.profile && character.profile.level));
    if (!(topLevel >= FAREWELL_LEVEL && baseLevel < FAREWELL_LEVEL)) return null;
    if (tracking.farewell && tracking.farewell.attr) return null;
    const { totals, highestAttrs } = highestAttributeTotals(character);
    const blockedByEarlier = farewellBlockedByEarlier(character, tracking, baseLevel, topLevel);
    if (!blockedByEarlier && highestAttrs.length === 1) return null;
    return {
      level: FAREWELL_LEVEL,
      bonus: FAREWELL_BONUS,
      highestAttrs,
      suggestedAttr: highestAttrs[0],
      totals,
      blockedByEarlier,
    };
  }

  /** 选择告别平凡的超凡属性。 */
  function chooseFarewell(character, attr) {
    if (!character || typeof character !== 'object') return { ok: false, reason: 'invalid_character' };
    const tracking = character.talentGrowth && typeof character.talentGrowth === 'object' && !Array.isArray(character.talentGrowth)
      ? character.talentGrowth
      : trackingOf(character);
    if (!character.talentGrowth) character.talentGrowth = tracking;
    const baseLevel = baseLevelOf(tracking);
    const topLevel = Math.max(baseLevel, growthLevelOf(character.profile && character.profile.level));
    if (topLevel < FAREWELL_LEVEL) return { ok: false, reason: 'level_too_low' };
    if (typeof attr !== 'string' || !ATTR_LABEL[attr]) return { ok: false, reason: 'invalid_attribute' };
    tracking.farewell = { attr };
    reconcileTalentGrowth(character);
    reconcileKnowledgeGrowth(character);
    return { ok: true, attr };
  }

  // ------------------------------------------------------------------------
  // Knowledge helpers: origin parsing, quick add/upgrade & growth tracking
  // ------------------------------------------------------------------------

  function parseKnowledgeLevelNum(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? Math.trunc(raw) : null;
    const text = String(raw ?? '').trim();
    if (!text) return null;
    const match = text.match(/-?\d+/);
    if (!match) return null;
    const value = Number(match[0]);
    return Number.isFinite(value) ? Math.trunc(value) : null;
  }

  function formatKnowledgeLevel(n) {
    const value = Number(n);
    return 'Lv.' + (Number.isFinite(value) ? Math.trunc(value) : 1);
  }

  function findKnowledgeEntry(c, name) {
    const target = String(name ?? '').trim();
    if (!c || !Array.isArray(c.knowledge) || !target) return null;
    return c.knowledge.find(item => item && String(item.name ?? '').trim() === target) || null;
  }

  /** 过滤掉导语里的非知识短语（选择说明、等级说明、句子片段等），保留知识候选名。 */
  function looksLikeKnowledgeName(name) {
    const text = String(name ?? '').trim();
    if (!text || text.length > 32) return false;
    const core = text.replace(/（[^）]*）|\([^)]*\)/g, '').trim();
    if (!core) return false;
    if (/^(?:lv\.?|level|等级)\s*-?\d+/i.test(core)) return false;
    if (/[，。；：！？\r\n\t]/.test(text)) return false;
    if (/(?:选择|获得|以下|可选|默认|初始|技能|列表|项目|机会|点数|提升|升级|重复)/.test(core)) return false;
    if (/^(?:知识|专业知识|基础知识)$/.test(core)) return false;
    return true;
  }

  /** 解析故乡导语：默认必得知识、可选候选知识、快捷档位与自由输入规则。 */
  function parseOriginKnowledgeGuide(originMeta) {
    const guide = String(originMeta && originMeta.guide ? originMeta.guide : '');
    const metaName = String(originMeta && originMeta.name ? originMeta.name : '').trim();
    const metaGroup = String(originMeta && originMeta.group ? originMeta.group : '').trim();
    const source = /^(?:异界|殊途|异变)/.test(metaName)
      ? metaName
      : (/^(?:异界|殊途|异变)$/.test(metaGroup) ? metaGroup : (metaName || metaGroup));

    let levelModes = ['Lv.1', 'Lv.2', 'Lv.3'];
    let allowCustom = false;
    let maxLevel = null;
    let defaultMode = 'Lv.1';
    if (/^异界/.test(source) || /^异界/.test(metaGroup)) {
      levelModes = ['+1']; allowCustom = false; maxLevel = 4; defaultMode = '+1';
    } else if (/^童话/.test(source)) {
      levelModes = ['Lv.4', 'Lv.1', 'Lv.-1']; allowCustom = false; defaultMode = 'Lv.1';
    } else if (/^俗世/.test(source)) {
      levelModes = ['Lv.1', 'Lv.2', 'Lv.3', '+1']; allowCustom = true; defaultMode = 'Lv.1';
    } else if (/^殊途/.test(source)) {
      const immortal = /仙/.test(metaName) || /仙/.test(metaGroup) || /仙/.test(guide);
      if (immortal) {
        levelModes = ['+1', 'Lv.2', 'Lv.3', 'Lv.4']; allowCustom = false; maxLevel = 4; defaultMode = 'Lv.2';
      } else {
        levelModes = ['+1', 'Lv.1', 'Lv.2', 'Lv.3']; allowCustom = false; maxLevel = 3; defaultMode = '+1';
      }
    } else if (/^星海/.test(source)) {
      levelModes = ['Lv.3', 'Lv.2', 'Lv.1']; allowCustom = true; defaultMode = 'Lv.2';
    } else if (/^异变/.test(source)) {
      levelModes = ['Lv.2', 'Lv.3']; allowCustom = true; defaultMode = 'Lv.2';
    } else if (/^战维/.test(source)) {
      levelModes = ['Lv.4']; allowCustom = true; defaultMode = 'Lv.4';
    } else if (/^废土/.test(source)) {
      levelModes = ['Lv.2']; allowCustom = false; defaultMode = 'Lv.2';
    } else if (/^江湖/.test(source)) {
      levelModes = ['Lv.1', 'Lv.3', '+1']; allowCustom = false; defaultMode = 'Lv.1';
    } else {
      levelModes = ['Lv.1', 'Lv.2', 'Lv.3']; allowCustom = true; defaultMode = 'Lv.1';
    }

    const defaults = [];
    const defaultNames = new Set();
    const defaultRe = /「([^」]+)」\s*(?:lv\.?\s*(-?\d+))/gi;
    let dm;
    while ((dm = defaultRe.exec(guide)) !== null) {
      const name = String(dm[1] || '').trim();
      const level = Number(dm[2]);
      if (!name || !Number.isFinite(level) || defaultNames.has(name)) continue;
      defaultNames.add(name);
      defaults.push({ name, level });
    }

    // 仅从可选区块提取候选知识：兼容江湖/异界/童话/殊途/废土/星海等不同导语。
    const markers = [
      /此外[，,]?\s*(?:你)?(?:还)?(?:可以|可获得)/g,
      /那之后[，,]?/g,
      /可用的自选列表/g,
      /(?:可以|可)?(?:从|在)以下/g,
      /可以从\s*[\[「]/g,
      /自由选择/g,
    ];
    let choiceStart = -1;
    for (const marker of markers) {
      marker.lastIndex = 0;
      const found = marker.exec(guide);
      if (found && (choiceStart < 0 || found.index < choiceStart)) choiceStart = found.index;
    }
    const choiceRegion = choiceStart >= 0 ? guide.slice(choiceStart) : guide;
    const choices = [];
    const choiceNames = new Set();
    const tokenRes = [/「([^」\n]+)」/g, /\[([^\[\]\n]+)\]/g];
    for (const tokenRe of tokenRes) {
      let tm;
      while ((tm = tokenRe.exec(choiceRegion)) !== null) {
        const name = String(tm[1] || '').trim();
        if (!name || defaultNames.has(name) || choiceNames.has(name)) continue;
        if (!looksLikeKnowledgeName(name)) continue;
        choiceNames.add(name);
        choices.push(name);
      }
    }
    return { defaults, choices, levelModes, allowCustom, defaultMode, maxLevel };
  }

  function originRuleForCurrent() {
    const originMeta = current && current.profile ? ORIGIN_BY_NAME[current.profile.origin] : null;
    return originMeta ? parseOriginKnowledgeGuide(originMeta) : null;
  }

  function selectedOriginKnowledgeMode(rule) {
    if (!rule || !Array.isArray(rule.levelModes) || !rule.levelModes.length) return 'Lv.1';
    return rule.levelModes.includes(ui.originKnowledgeMode) ? ui.originKnowledgeMode : rule.defaultMode;
  }

  /** 按快捷档位加入或升级知识；同名知识始终复用同一行，不重复插入。 */
  function upsertKnowledgeWithMode(c, name, mode, { maxLevel = null } = {}) {
    if (!c || typeof c !== 'object') return { ok: false, reason: 'invalid_character' };
    if (!Array.isArray(c.knowledge)) c.knowledge = [];
    const cleanName = String(name ?? '').trim();
    if (!cleanName) return { ok: false, reason: 'empty_name' };
    const rawMode = String(mode ?? '').trim();
    const existing = findKnowledgeEntry(c, cleanName);
    const cap = maxLevel === null || maxLevel === undefined || maxLevel === ''
      ? null
      : parseKnowledgeLevelNum(maxLevel);
    if (rawMode === '+1') {
      if (!existing) {
        const created = { id: uid('knowledge'), name: cleanName, level: 'Lv.1', proficiency: 0 };
        c.knowledge.push(created);
        return { ok: true, action: 'added', name: cleanName, level: created.level, maxLevel: cap };
      }
      const parsed = parseKnowledgeLevelNum(existing.level);
      const currentLv = parsed === null ? 1 : parsed;
      if (cap !== null && currentLv >= cap) {
        return { ok: false, reason: 'max_level', name: cleanName, level: formatKnowledgeLevel(currentLv), maxLevel: cap };
      }
      existing.level = formatKnowledgeLevel(currentLv + 1);
      return { ok: true, action: 'updated', name: cleanName, level: existing.level, previousLevel: formatKnowledgeLevel(currentLv), maxLevel: cap };
    }
    const targetLv = parseKnowledgeLevelNum(rawMode);
    if (targetLv === null) return { ok: false, reason: 'invalid_mode', name: cleanName, mode: rawMode };
    if (!existing) {
      const created = { id: uid('knowledge'), name: cleanName, level: formatKnowledgeLevel(targetLv), proficiency: 0 };
      c.knowledge.push(created);
      return { ok: true, action: 'added', name: cleanName, level: created.level, maxLevel: cap };
    }
    const parsed = parseKnowledgeLevelNum(existing.level);
    const currentLv = parsed === null ? 1 : parsed;
    const nextLv = Math.max(currentLv, targetLv);
    if (nextLv === currentLv) {
      return { ok: false, reason: 'already_mastered', name: cleanName, level: formatKnowledgeLevel(currentLv), maxLevel: cap };
    }
    existing.level = formatKnowledgeLevel(nextLv);
    return { ok: true, action: 'updated', name: cleanName, level: existing.level, previousLevel: formatKnowledgeLevel(currentLv), maxLevel: cap };
  }

  /** 增加知识熟练度：满 100 按《知识规则》进位提升等级，余数保留为当前熟练度。 */
  function addKnowledgeProficiency(c, name, delta) {
    if (!c || typeof c !== 'object') return { learned: false, leveledUp: false, newLevel: null, proficiency: 0, reason: 'invalid_character' };
    if (!Array.isArray(c.knowledge)) c.knowledge = [];
    const cleanName = String(name ?? '').trim();
    if (!cleanName) return { learned: false, leveledUp: false, newLevel: null, proficiency: 0, reason: 'empty_name' };
    const existing = findKnowledgeEntry(c, cleanName);
    if (!existing) {
      c.knowledge.push({ id: uid('knowledge'), name: cleanName, level: 'Lv.1', proficiency: 0 });
      return { learned: true, leveledUp: false, newLevel: 1, proficiency: 0 };
    }
    const parsed = parseKnowledgeLevelNum(existing.level);
    const lv = parsed === null ? 1 : parsed;
    const totalProf = num(existing.proficiency) + num(delta);
    if (totalProf >= 100) {
      const levelGain = Math.floor(totalProf / 100);
      const newLevel = lv + levelGain;
      existing.level = formatKnowledgeLevel(newLevel);
      existing.proficiency = round(totalProf % 100);
      return { learned: false, leveledUp: true, newLevel, proficiency: existing.proficiency };
    }
    existing.proficiency = round(totalProf);
    return { learned: false, leveledUp: false, newLevel: lv, proficiency: existing.proficiency };
  }

  function knowledgeProficiencyToast(name, result, gain) {
    if (!result) return '';
    if (result.learned) return `已习得「${name}」Lv.1（熟练度 0）`;
    if (result.leveledUp) return `「${name}」熟练度 +${fmt(gain)}，提升至 ${formatKnowledgeLevel(result.newLevel)}（剩余熟练度 ${fmt(result.proficiency)}）`;
    return `「${name}」熟练度 +${fmt(gain)}（当前 ${fmt(result.proficiency)}，${formatKnowledgeLevel(result.newLevel)}）`;
  }

  /** 读取 character.featureNotes.__knowledgeGrowth（JSON 字符串），不存在或损坏时返回 null。 */
  function readKnowledgeGrowth(c) {
    if (!c || typeof c !== 'object') return null;
    const notes = c.featureNotes && typeof c.featureNotes === 'object' ? c.featureNotes : null;
    const raw = notes ? notes.__knowledgeGrowth : null;
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const baseRaw = Number(parsed.baseLevel);
      const state = {
        cls: typeof parsed.cls === 'string' ? parsed.cls : '',
        baseLevel: Number.isFinite(baseRaw) && baseRaw >= 1 ? Math.floor(baseRaw) : 1,
        applied: [],
        originDone: typeof parsed.originDone === 'boolean' ? parsed.originDone : null,
        originName: typeof parsed.originName === 'string' ? parsed.originName : '',
      };
      const seen = new Set();
      for (const entry of (Array.isArray(parsed.applied) ? parsed.applied : [])) {
        if (!entry || typeof entry !== 'object') continue;
        const level = Number(entry.level);
        if (!Number.isInteger(level) || level < 1 || seen.has(level)) continue;
        seen.add(level);
        state.applied.push({ level, summary: typeof entry.summary === 'string' ? entry.summary : String(entry.summary ?? '') });
      }
      state.applied.sort((a, b) => a.level - b.level);
      if (parsed.draft && typeof parsed.draft === 'object' && !Array.isArray(parsed.draft)) {
        const draftLevel = Math.floor(Number(parsed.draft.level) || 0);
        if (draftLevel >= 1) {
          state.draft = {
            level: draftLevel,
            step1Done: parsed.draft.step1Done === true,
            step2Done: parsed.draft.step2Done === true,
            step3Done: parsed.draft.step3Done === true,
            step1Name: typeof parsed.draft.step1Name === 'string' ? parsed.draft.step1Name : '',
            step2Name: typeof parsed.draft.step2Name === 'string' ? parsed.draft.step2Name : '',
            step3Name: typeof parsed.draft.step3Name === 'string' ? parsed.draft.step3Name : '',
          };
        }
      }
      return state;
    } catch (error) {
      return null;
    }
  }

  function writeKnowledgeGrowth(c, state) {
    if (!c || typeof c !== 'object') return c;
    if (!c.featureNotes || typeof c.featureNotes !== 'object' || Array.isArray(c.featureNotes)) c.featureNotes = {};
    if (!state || typeof state !== 'object') {
      delete c.featureNotes.__knowledgeGrowth;
      return c;
    }
    const baseRaw = Number(state.baseLevel);
    const applied = [];
    const seen = new Set();
    for (const entry of (Array.isArray(state.applied) ? state.applied : [])) {
      if (!entry || typeof entry !== 'object') continue;
      const level = Number(entry.level);
      if (!Number.isInteger(level) || level < 1 || seen.has(level)) continue;
      seen.add(level);
      applied.push({ level, summary: typeof entry.summary === 'string' ? entry.summary : String(entry.summary ?? '') });
    }
    applied.sort((a, b) => a.level - b.level);
    const out = {
      cls: typeof state.cls === 'string' ? state.cls : '',
      baseLevel: Number.isFinite(baseRaw) && baseRaw >= 1 ? Math.floor(baseRaw) : 1,
      applied,
    };
    if (typeof state.originDone === 'boolean') out.originDone = state.originDone;
    if (typeof state.originName === 'string' && state.originName.trim()) out.originName = state.originName.trim();
    if (state.draft && typeof state.draft === 'object' && !Array.isArray(state.draft)) {
      const draftLevel = Math.floor(Number(state.draft.level) || 0);
      if (draftLevel >= 1) {
        out.draft = {
          level: draftLevel,
          step1Done: state.draft.step1Done === true,
          step2Done: state.draft.step2Done === true,
          step3Done: state.draft.step3Done === true,
          step1Name: typeof state.draft.step1Name === 'string' ? state.draft.step1Name : '',
          step2Name: typeof state.draft.step2Name === 'string' ? state.draft.step2Name : '',
          step3Name: typeof state.draft.step3Name === 'string' ? state.draft.step3Name : '',
        };
      }
    }
    c.featureNotes.__knowledgeGrowth = JSON.stringify(out);
    return c;
  }

  /** 初始化/校正学识增长记账：不追溯旧角色、改职业重置、降级清理；旧卡默认不弹出建卡初始知识选择。 */
  function reconcileKnowledgeGrowth(c) {
    if (!c || typeof c !== 'object') return c;
    const clsName = c.profile && typeof c.profile.cls === 'string' ? c.profile.cls : '';
    const originName = c.profile && typeof c.profile.origin === 'string' ? c.profile.origin.trim() : '';
    const currentLevel = Math.max(1, growthLevelOf(c.profile && c.profile.level));
    const hasExistingKnowledge = Array.isArray(c.knowledge) && c.knowledge.some(item => item && String(item.name || '').trim());
    const inferOriginDone = hasExistingKnowledge || currentLevel > 1;
    let state = readKnowledgeGrowth(c);
    if (!state) {
      const inherited = Boolean(c.talentGrowth && c.talentGrowth.cls === clsName);
      state = {
        cls: clsName,
        baseLevel: inherited ? currentLevel : 1,
        applied: [],
        originDone: inferOriginDone,
        originName: inferOriginDone ? originName : '',
      };
      writeKnowledgeGrowth(c, state);
      return c;
    }
    let changed = false;
    if (typeof state.originDone !== 'boolean') {
      state.originDone = inferOriginDone;
      if (state.originDone && originName && !state.originName) state.originName = originName;
      changed = true;
    } else if (state.originDone === true && originName && state.originName && state.originName !== originName && currentLevel <= 1 && !hasExistingKnowledge) {
      state.originDone = false;
      state.originName = '';
      changed = true;
    }
    if (state.cls !== clsName) {
      state = {
        cls: clsName,
        baseLevel: currentLevel,
        applied: [],
        draft: null,
        originDone: state.originDone,
        originName: state.originName || '',
      };
      changed = true;
    } else {
      const baseLevel = Math.max(1, Math.floor(Number(state.baseLevel) || 1));
      if (state.baseLevel !== baseLevel) { state.baseLevel = baseLevel; changed = true; }
      const filtered = state.applied.filter(entry => entry.level <= currentLevel);
      if (filtered.length !== state.applied.length) { state.applied = filtered; changed = true; }
      if (state.draft) {
        const draftLevel = Math.floor(Number(state.draft.level) || 0);
        const appliedLevels = new Set(state.applied.map(entry => entry.level));
        if (draftLevel > currentLevel || draftLevel <= 0 || draftLevel <= state.baseLevel || appliedLevels.has(draftLevel)) {
          delete state.draft;
          changed = true;
        }
      }
    }
    if (changed) writeKnowledgeGrowth(c, state);
    return c;
  }

  /** 是否处于建卡阶段的故乡初始知识可点选状态（旧卡或已确认完成时返回 false）。 */
  function isOriginKnowledgePickerActive(c) {
    if (!c || typeof c !== 'object') return false;
    const originName = c.profile && typeof c.profile.origin === 'string' ? c.profile.origin.trim() : '';
    if (!originName || !ORIGIN_BY_NAME[originName]) return false;
    const state = readKnowledgeGrowth(c);
    if (state && typeof state.originDone === 'boolean') return !state.originDone;
    const currentLevel = Math.max(1, growthLevelOf(c.profile && c.profile.level));
    const hasExistingKnowledge = Array.isArray(c.knowledge) && c.knowledge.some(item => item && String(item.name || '').trim());
    return !hasExistingKnowledge && currentLevel <= 1;
  }

  /** 当前最早未处理的学识增长等级；没有待选时返回 null。 */
  function pendingKnowledgeGrowth(c) {
    if (!c || typeof c !== 'object') return null;
    const clsName = c.profile && typeof c.profile.cls === 'string' ? c.profile.cls : '';
    const rule = CLASS_KNOWLEDGE_GROWTH_RULES[clsName];
    if (!rule) return null;
    const state = readKnowledgeGrowth(c);
    if (!state || state.cls !== clsName) return null;
    const currentLevel = Math.max(1, growthLevelOf(c.profile && c.profile.level));
    const baseLevel = Math.max(1, Math.floor(Number(state.baseLevel) || 1));
    if (currentLevel <= baseLevel) return null;
    const applied = new Set((Array.isArray(state.applied) ? state.applied : []).map(entry => Number(entry.level)));
    const pendingLevels = [];
    for (let level = baseLevel + 1; level <= currentLevel; level += 1) {
      if (!applied.has(level)) pendingLevels.push(level);
    }
    if (!pendingLevels.length) return null;
    const nextLevel = pendingLevels[0];
    const draft = state.draft && Number(state.draft.level) === nextLevel ? { ...state.draft } : null;
    return { cls: state.cls, rule, nextLevel, pending: pendingLevels.length, draft };
  }

  function ensureKnowledgeGrowthDraft(state, level) {
    if (!state) return null;
    if (state.draft && Number(state.draft.level) === Number(level)) return state.draft;
    state.draft = {
      level,
      step1Done: false,
      step2Done: false,
      step3Done: false,
      step1Name: '',
      step2Name: '',
      step3Name: '',
    };
    return state.draft;
  }

  /** 生命值/精神力当前值：null = 未消耗、跟随当前上限；数值保留原始值，由派生按上限夹取。 */
  function normalizeCurrentVital(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    if (!Number.isFinite(n)) return null;
    return Math.max(0, n);
  }

  function resolveCurrentVital(raw, max) {
    const ceiling = round(Math.max(0, num(max)));
    if (raw === null || raw === undefined || raw === '') return ceiling;
    const n = Number(raw);
    if (!Number.isFinite(n)) return ceiling;
    return round(Math.min(ceiling, Math.max(0, n)));
  }

  function pathGet(obj, path) {
    return String(path).split('.').reduce((acc, key) => (acc === null || acc === undefined ? undefined : acc[key]), obj);
  }

  function pathSet(obj, path, value) {
    const keys = String(path).split('.');
    let holder = obj;
    for (let i = 0; i < keys.length - 1; i += 1) {
      const key = keys[i];
      if (holder[key] === null || typeof holder[key] !== 'object') holder[key] = {};
      holder = holder[key];
    }
    holder[keys[keys.length - 1]] = value;
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function sum(numbers) {
    return round(numbers.reduce((acc, item) => acc + num(item), 0));
  }

  function firstChar(name) {
    const text = String(name || '').trim();
    return text ? Array.from(text)[0] : '旅';
  }

  function icon(name, extraClass = '') {
    return `<svg${extraClass ? ` class="${extraClass}"` : ''} aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  // ------------------------------------------------------------------------
  // Appearance images & avatar helpers
  // ------------------------------------------------------------------------

  const MAX_APPEARANCE_SIDE = 1600;
  const MAX_GIF_BYTES = 4 * 1024 * 1024;
  const PROFILE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
  const MAX_PROFILE_IMAGES = 30;

  function isSafeImageId(value) {
    return typeof value === 'string' && value.length > 0 && value.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
  }

  function nonNegativeInt(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.floor(n);
  }

  function clampNumber(value, min, max) {
    const n = Number(value);
    return Math.min(max, Math.max(min, Number.isFinite(n) ? n : min));
  }

  function roundCropNumber(value) {
    return Math.round(Number(value) * 10000) / 10000;
  }

  function formatFileSize(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    return (n / (1024 * 1024)).toFixed(2).replace(/\.00$/, '') + ' MB';
  }

  function normalizeAppearanceImages(value) {
    if (!Array.isArray(value)) return [];
    const result = [];
    const seen = new Set();
    for (const entry of value) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      if (!isSafeImageId(entry.id) || seen.has(entry.id)) continue;
      const mime = typeof entry.mime === 'string' ? entry.mime.trim().toLowerCase() : '';
      if (!PROFILE_IMAGE_MIMES.has(mime)) continue;
      seen.add(entry.id);
      result.push({
        id: entry.id,
        label: entry.label === null || entry.label === undefined ? '' : String(entry.label),
        mime,
        width: nonNegativeInt(entry.width),
        height: nonNegativeInt(entry.height),
        sizeBytes: nonNegativeInt(entry.sizeBytes),
        createdAt: nonNegativeInt(entry.createdAt),
      });
      if (result.length >= MAX_PROFILE_IMAGES) break;
    }
    return result;
  }

  function cropNumberValue(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : null;
    if (typeof value === 'string' && value.trim() !== '') {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  }

  function normalizeAvatarCropValue(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const x = cropNumberValue(value.x);
    const y = cropNumberValue(value.y);
    const zoom = cropNumberValue(value.zoom);
    if (x === null && y === null && zoom === null) return null;
    return {
      x: roundCropNumber(clampNumber(x === null ? 0 : x, -2, 2)),
      y: roundCropNumber(clampNumber(y === null ? 0 : y, -2, 2)),
      zoom: roundCropNumber(clampNumber(zoom === null ? 1 : zoom, 1, 4)),
    };
  }

  function characterImageUrl(charId, imageId) {
    return `/api/v1/characters/${encodeURIComponent(charId)}/images/${encodeURIComponent(imageId)}`;
  }

  function characterAvatarUrl(charId, updatedAt) {
    const version = updatedAt ? '?v=' + encodeURIComponent(updatedAt) : '';
    return `/api/v1/characters/${encodeURIComponent(charId)}/avatar${version}`;
  }

  // ---- Android WebView 媒体水合 ----
  // Android Capacitor WebView 中 <img src="/api/v1/..."> 走原生资源请求，不经过 window.fetch 拦截器，
  // 会导致上传的立绘和头像裂图。桌面/Web 端保持普通 src 原样；仅 Android 端通过已拦截的 fetch
  // 取出二进制转成 blob: URL 后再赋给 src。
  const ANDROID_MEDIA_CACHE_LIMIT = 60;
  const androidMediaBlobUrls = new Map();
  const androidMediaPending = new Map();
  function isAndroidMediaApiPath(url) {
    return typeof url === 'string' && url.startsWith('/api/v1/');
  }
  function resolveAndroidMediaUrl(apiUrl) {
    if (!isNativeLocal() || !isAndroidMediaApiPath(apiUrl)) return Promise.resolve(apiUrl);
    if (androidMediaBlobUrls.has(apiUrl)) return Promise.resolve(androidMediaBlobUrls.get(apiUrl));
    if (androidMediaPending.has(apiUrl)) return androidMediaPending.get(apiUrl);
    const pending = fetch(apiUrl)
      .then(response => {
        if (!response || !response.ok) throw new Error('图片读取失败');
        return response.blob();
      })
      .then(blob => {
        const blobUrl = URL.createObjectURL(blob);
        androidMediaBlobUrls.set(apiUrl, blobUrl);
        while (androidMediaBlobUrls.size > ANDROID_MEDIA_CACHE_LIMIT) {
          const oldestKey = androidMediaBlobUrls.keys().next().value;
          const oldestUrl = androidMediaBlobUrls.get(oldestKey);
          androidMediaBlobUrls.delete(oldestKey);
          try { URL.revokeObjectURL(oldestUrl); } catch (error) { /* ignore */ }
        }
        return blobUrl;
      })
      .finally(() => { androidMediaPending.delete(apiUrl); });
    androidMediaPending.set(apiUrl, pending);
    return pending;
  }
  function revokeAndroidMediaForChar(charId) {
    if (!isNativeLocal() || !charId) return;
    const marker = `/api/v1/characters/${encodeURIComponent(charId)}/`;
    for (const [apiUrl, blobUrl] of Array.from(androidMediaBlobUrls.entries())) {
      if (apiUrl.indexOf(marker) === -1) continue;
      androidMediaBlobUrls.delete(apiUrl);
      try { URL.revokeObjectURL(blobUrl); } catch (error) { /* ignore */ }
    }
  }
  function imgSrcAttrs(apiUrl, extra = '') {
    if (!isNativeLocal()) return `src="${esc(apiUrl)}"${extra}`;
    if (androidMediaBlobUrls.has(apiUrl)) return `src="${esc(androidMediaBlobUrls.get(apiUrl))}"${extra}`;
    // 未水合前不输出空的 src，避免触发 onerror 把 <img> 删掉。
    return `data-android-src="${esc(apiUrl)}"${extra}`;
  }
  function hydrateAndroidImages(root = document) {
    if (!isNativeLocal() || !root || typeof root.querySelectorAll !== 'function') return;
    const images = root.querySelectorAll('img[data-android-src]');
    for (const img of images) {
      const apiUrl = img.getAttribute('data-android-src');
      if (!apiUrl) continue;
      img.removeAttribute('data-android-src');
      resolveAndroidMediaUrl(apiUrl).then(blobUrl => {
        img.src = blobUrl;
      }).catch(() => {
        if (img.classList && img.classList.contains('avatar-img')) img.remove();
      });
    }
  }

  function avatarIdentityOf(charOrSummary) {
    if (!charOrSummary || typeof charOrSummary !== 'object') return null;
    const profile = charOrSummary.profile && typeof charOrSummary.profile === 'object' ? charOrSummary.profile : null;
    const charId = typeof charOrSummary.id === 'string' ? charOrSummary.id : '';
    const rawName = profile ? profile.name : charOrSummary.name;
    const avatarImageId = profile ? profile.avatarImageId : charOrSummary.avatarImageId;
    const avatarUpdatedAt = profile ? profile.avatarUpdatedAt : charOrSummary.avatarUpdatedAt;
    if (!charId || !avatarImageId) return null;
    const name = String(rawName === null || rawName === undefined ? '' : rawName).trim() || '未命名角色';
    return { charId, name, avatarImageId, avatarUpdatedAt };
  }

  function renderAvatarContent(charOrSummary, fallbackName) {
    const identity = avatarIdentityOf(charOrSummary);
    const rawFallbackName = fallbackName || (charOrSummary && (charOrSummary.name || (charOrSummary.profile && charOrSummary.profile.name)));
    const name = (identity && identity.name) || String(rawFallbackName || '').trim() || '未命名角色';
    const fallback = `<span class="avatar-fallback">${esc(firstChar(name))}</span>`;
    if (!identity) return fallback;
    const avatarExtra = ` alt="${esc(name)}头像" loading="lazy" onerror="this.remove()"`;
    return `<img class="avatar-img" ${imgSrcAttrs(characterAvatarUrl(identity.charId, identity.avatarUpdatedAt), avatarExtra)}>${fallback}`;
  }

  function appearanceImagesOf(character) {
    const profile = character && character.profile ? character.profile : null;
    return profile && Array.isArray(profile.appearanceImages) ? profile.appearanceImages : [];
  }

  function currentAppearanceImages() {
    return appearanceImagesOf(current);
  }

  function findAppearanceImage(imageId) {
    return currentAppearanceImages().find(img => img && img.id === imageId) || null;
  }

  function applyCharacterMediaResult(response) {
    if (!response || !response.character) return null;
    const updated = normalizeCharacter(response.character);
    if (response.revision !== undefined) serverRevisions.set(updated.id, response.revision);
    if (response.updatedAt) RUNTIME.lastSavedAt = response.updatedAt;
    const index = store.characters.findIndex(c => c.id === updated.id);
    if (index >= 0) store.characters[index] = updated;
    else store.characters.push(updated);
    if (current && current.id === updated.id) current = updated;
    if (current) store.activeId = current.id;
    revokeAndroidMediaForChar(updated.id);
    setSaveState('saved');
    refreshLive();
    return updated;
  }

  function ensureImageUploadInput() {
    let input = $('#profileImageUpload');
    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      input.id = 'profileImageUpload';
      input.accept = 'image/png,image/jpeg,image/webp,image/gif';
      input.multiple = true;
      input.hidden = true;
      document.body.appendChild(input);
    }
    return input;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('读取图片失败'));
      reader.readAsDataURL(file);
    });
  }

  function loadImageFromSource(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('无法解码这张图片'));
      if (isNativeLocal() && typeof src === 'string' && src.startsWith('/api/v1/')) {
        resolveAndroidMediaUrl(src).then(blobUrl => { img.src = blobUrl; }).catch(reject);
      } else {
        img.src = src;
      }
    });
  }

  function detectCanvasWebp() {
    try {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      return probe.toDataURL('image/webp', 0.86).indexOf('data:image/webp') === 0;
    } catch (error) {
      return false;
    }
  }

  let canvasWebpSupport = null;
  function supportsCanvasWebp() {
    if (canvasWebpSupport === null) canvasWebpSupport = detectCanvasWebp();
    return canvasWebpSupport;
  }

  function canvasToBestDataUrl(canvas, quality) {
    if (supportsCanvasWebp()) {
      const webp = canvas.toDataURL('image/webp', quality);
      if (webp.indexOf('data:image/webp') === 0) return webp;
    }
    return canvas.toDataURL('image/jpeg', quality);
  }

  async function prepareAppearanceImage(file) {
    const type = String(file.type || '').toLowerCase();
    if (!PROFILE_IMAGE_MIMES.has(type)) throw new Error('仅支持 PNG / JPEG / WebP / GIF 图片');
    if (type === 'image/gif') {
      if (file.size > MAX_GIF_BYTES) throw new Error('GIF 超过 4MB，为保留动图请压缩后再上传');
      const dataUrl = await readFileAsDataUrl(file);
      const img = await loadImageFromSource(dataUrl);
      return { dataUrl, width: img.naturalWidth || 0, height: img.naturalHeight || 0 };
    }
    const objectUrl = URL.createObjectURL(file);
    try {
      const img = await loadImageFromSource(objectUrl);
      const naturalWidth = img.naturalWidth || 0;
      const naturalHeight = img.naturalHeight || 0;
      if (!naturalWidth || !naturalHeight) throw new Error('图片尺寸无法识别');
      const scale = Math.min(1, MAX_APPEARANCE_SIDE / Math.max(naturalWidth, naturalHeight));
      const width = Math.max(1, Math.round(naturalWidth * scale));
      const height = Math.max(1, Math.round(naturalHeight * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('浏览器无法处理这张图片');
      if (!supportsCanvasWebp()) {
        ctx.fillStyle = '#f4f0e4';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      const dataUrl = canvasToBestDataUrl(canvas, 0.86);
      if (!dataUrl || dataUrl.indexOf('data:image/') !== 0) throw new Error('图片压缩失败');
      return { dataUrl, width, height };
    } finally {
      try { URL.revokeObjectURL(objectUrl); } catch (error) { /* ignore */ }
    }
  }

  let imageUploadBusy = false;
  async function uploadAppearanceImages(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法上传外貌图片', 'error', 4200); return; }
    if (imageUploadBusy) { toast('正在上传图片，请稍候…'); return; }
    imageUploadBusy = true;
    try {
      const saved = await flushSave();
      if (!saved) { toast('当前角色尚未保存成功，暂时无法上传外貌图片', 'error', 4600); return; }
      const charId = current.id;
      const hadAvatar = Boolean(current.profile && current.profile.avatarImageId);
      const failures = [];
      let uploaded = 0;
      let firstUploadedId = '';
      for (const file of files) {
        if (!RUNTIME.ready || current.id !== charId) break;
        if (currentAppearanceImages().length >= MAX_PROFILE_IMAGES) {
          toast(`每个角色最多保存 ${MAX_PROFILE_IMAGES} 张外貌图片`, 'error', 4200);
          break;
        }
        const label = String(file.name || '立绘').replace(/\.[^.]+$/, '').trim().slice(0, 80) || '立绘';
        try {
          const prepared = await prepareAppearanceImage(file);
          const response = await apiRequest(`/characters/${encodeURIComponent(charId)}/images`, {
            method: 'POST',
            body: { dataUrl: prepared.dataUrl, label, width: prepared.width, height: prepared.height },
          });
          applyCharacterMediaResult(response);
          uploaded += 1;
          const latest = currentAppearanceImages();
          if (!firstUploadedId) firstUploadedId = (response.image && response.image.id) || (latest.length ? latest[latest.length - 1].id : '');
          updateChrome();
          if (activeRoute === 'profile') renderRoute({ keepScroll: true });
        } catch (error) {
          failures.push(`${file.name || '图片'}：${error && error.message ? error.message : '上传失败'}`);
        }
      }
      if (uploaded > 0) {
        toast(`已上传 ${uploaded} 张外貌图片${failures.length ? `，${failures.length} 张失败` : ''}`, failures.length ? 'error' : 'success', 4200);
        if (!hadAvatar && current.profile && !current.profile.avatarImageId && firstUploadedId) {
          toast('已添加立绘，点「设为头像」或头像即可裁剪角色头像', 'success', 4800);
        }
        if (activeRoute !== 'profile') {
          updateChrome();
          renderRoute({ keepScroll: true });
        }
      } else if (failures.length) {
        toast(`上传失败：${failures[0]}`, 'error', 5200);
      }
      if (failures.length && uploaded > 0) toast(`部分图片未上传：${failures.slice(0, 2).join('；')}`, 'error', 5600);
    } finally {
      imageUploadBusy = false;
    }
  }

  // ---- Avatar crop geometry (stage normalized units, crop x/y in stage widths) ----
  function cropImageMetrics(width, height, zoom) {
    const W = Math.max(1, Number(width) || 1);
    const H = Math.max(1, Number(height) || 1);
    const minSide = Math.min(W, H);
    const z = clampNumber(zoom || 1, 1, 4);
    const dispW = (W / minSide) * z;
    const dispH = (H / minSide) * z;
    return { W, H, minSide, zoom: z, dispW, dispH, bx: Math.max(0, (dispW - 1) / 2), by: Math.max(0, (dispH - 1) / 2) };
  }

  function clampCropOffset(x, y, width, height, zoom) {
    const m = cropImageMetrics(width, height, zoom);
    const bx = Math.min(2, m.bx);
    const by = Math.min(2, m.by);
    return { x: clampNumber(x, -bx, bx), y: clampNumber(y, -by, by) };
  }

  function faceCropY(width, height, zoom) {
    const m = cropImageMetrics(width, height, zoom);
    const by = Math.min(2, m.by);
    return clampNumber(0.25 * m.dispH, -by, by);
  }

  function buildAvatarCropState(imageId) {
    const meta = findAppearanceImage(imageId);
    if (!meta) return null;
    const W = Math.max(1, Number(meta.width) || 1);
    const H = Math.max(1, Number(meta.height) || 1);
    const profile = current.profile || {};
    const saved = profile.avatarImageId === imageId ? normalizeAvatarCropValue(profile.avatarCrop) : null;
    if (saved) {
      const zoom = clampNumber(saved.zoom, 1, 4);
      const clamped = clampCropOffset(saved.x, saved.y, W, H, zoom);
      return { mode: 'crop', imageId, W, H, zoom, x: clamped.x, y: clamped.y, restored: true, label: meta.label || '' };
    }
    const zoom = 1;
    return { mode: 'crop', imageId, W, H, zoom, x: 0, y: faceCropY(W, H, zoom), restored: false, label: meta.label || '' };
  }

  function ensureImageDialog() {
    return $('#imageDialog');
  }

  function syncAvatarCropDom() {
    const state = ui.imageDialog;
    const dialog = ensureImageDialog();
    if (!dialog || !state || state.mode !== 'crop') return;
    const stage = $('#avatarCropStage', dialog);
    const img = $('#avatarCropImage', dialog);
    if (!stage || !img) return;
    const size = stage.clientWidth || 260;
    const metrics = cropImageMetrics(state.W, state.H, 1);
    const baseW = metrics.dispW * size;
    const baseH = metrics.dispH * size;
    img.style.width = baseW.toFixed(2) + 'px';
    img.style.height = baseH.toFixed(2) + 'px';
    img.style.left = ((size - baseW) / 2).toFixed(2) + 'px';
    img.style.top = ((size - baseH) / 2).toFixed(2) + 'px';
    img.style.transform = `translate(${(state.x * size).toFixed(2)}px, ${(state.y * size).toFixed(2)}px) scale(${state.zoom.toFixed(4)})`;
    const zoomInput = $('#avatarCropZoom', dialog);
    if (zoomInput) zoomInput.value = state.zoom.toFixed(2);
    const zoomValue = $('#avatarCropZoomValue', dialog);
    if (zoomValue) zoomValue.textContent = state.zoom.toFixed(2) + '×';
  }

  function setAvatarCropZoom(nextZoom) {
    const state = ui.imageDialog;
    if (!state || state.mode !== 'crop') return;
    const zoom = clampNumber(Number(nextZoom) || 1, 1, 4);
    if (Math.abs(zoom - state.zoom) < 0.0001) { syncAvatarCropDom(); return; }
    const ratio = zoom / state.zoom;
    const clamped = clampCropOffset(state.x * ratio, state.y * ratio, state.W, state.H, zoom);
    state.zoom = zoom;
    state.x = clamped.x;
    state.y = clamped.y;
    state.restored = true;
    syncAvatarCropDom();
  }

  function applyAvatarCropPreset(preset) {
    const state = ui.imageDialog;
    if (!state || state.mode !== 'crop') return;
    if (preset === 'reset') {
      state.zoom = 1;
      state.x = 0;
      state.y = faceCropY(state.W, state.H, 1);
    } else if (preset === 'center') {
      const clamped = clampCropOffset(0, 0, state.W, state.H, state.zoom);
      state.x = clamped.x;
      state.y = clamped.y;
    } else {
      const clamped = clampCropOffset(0, faceCropY(state.W, state.H, state.zoom), state.W, state.H, state.zoom);
      state.x = clamped.x;
      state.y = clamped.y;
    }
    state.restored = true;
    syncAvatarCropDom();
  }

  function bindAvatarCropInteractions() {
    const dialog = ensureImageDialog();
    if (!dialog || !ui.imageDialog || ui.imageDialog.mode !== 'crop') return;
    const stage = $('#avatarCropStage', dialog);
    const img = $('#avatarCropImage', dialog);
    const zoomInput = $('#avatarCropZoom', dialog);
    if (!stage || !img) return;
    const syncNatural = () => {
      const state = ui.imageDialog;
      if (!state || state.mode !== 'crop') return;
      if (!img.naturalWidth || !img.naturalHeight) return;
      if (img.naturalWidth === state.W && img.naturalHeight === state.H) return;
      const W = img.naturalWidth;
      const H = img.naturalHeight;
      state.W = W;
      state.H = H;
      if (state.restored) {
        const c = clampCropOffset(state.x, state.y, W, H, state.zoom);
        state.x = c.x;
        state.y = c.y;
      } else {
        state.x = 0;
        state.y = faceCropY(W, H, state.zoom);
      }
      const sub = $('.image-modal-sub', dialog);
      if (sub) {
        const meta = findAppearanceImage(state.imageId);
        const label = String((meta && meta.label) || state.label || '未命名立绘').trim() || '未命名立绘';
        sub.textContent = `${label} · ${W}×${H}`;
      }
      syncAvatarCropDom();
    };
    if (img.complete && img.naturalWidth) syncNatural(); else img.addEventListener('load', syncNatural);
    let drag = null;
    stage.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const state = ui.imageDialog;
      if (!state || state.mode !== 'crop') return;
      drag = { pointerId: event.pointerId, startClientX: event.clientX, startClientY: event.clientY, startX: state.x, startY: state.y };
      stage.classList.add('is-dragging');
      try { stage.setPointerCapture(event.pointerId); } catch (error) { /* pointer capture unavailable */ }
      event.preventDefault();
    });
    stage.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const state = ui.imageDialog;
      if (!state || state.mode !== 'crop') return;
      const size = stage.clientWidth || 260;
      const nx = drag.startX + (event.clientX - drag.startClientX) / size;
      const ny = drag.startY + (event.clientY - drag.startClientY) / size;
      const clamped = clampCropOffset(nx, ny, state.W, state.H, state.zoom);
      state.x = clamped.x;
      state.y = clamped.y;
      state.restored = true;
      syncAvatarCropDom();
      event.preventDefault();
    });
    const endDrag = event => {
      if (!drag) return;
      if (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return;
      const pointerId = drag.pointerId;
      drag = null;
      stage.classList.remove('is-dragging');
      try { if (stage.hasPointerCapture && stage.hasPointerCapture(pointerId)) stage.releasePointerCapture(pointerId); } catch (error) { /* ignore */ }
    };
    stage.addEventListener('pointerup', endDrag);
    stage.addEventListener('pointercancel', endDrag);
    stage.addEventListener('lostpointercapture', () => { drag = null; stage.classList.remove('is-dragging'); });
    stage.addEventListener('wheel', event => {
      const state = ui.imageDialog;
      if (!state || state.mode !== 'crop') return;
      event.preventDefault();
      const delta = event.deltaY !== 0 ? event.deltaY : event.deltaX;
      setAvatarCropZoom(state.zoom * Math.exp(-delta * 0.0016));
    }, { passive: false });
    stage.addEventListener('dragstart', event => event.preventDefault());
    if (zoomInput) {
      zoomInput.addEventListener('input', () => {
        const state = ui.imageDialog;
        if (!state || state.mode !== 'crop') return;
        setAvatarCropZoom(Number(zoomInput.value));
      });
    }
    syncAvatarCropDom();
  }

  function renderImageDialog() {
    const dialog = ensureImageDialog();
    if (!dialog) return;
    const state = ui.imageDialog;
    if (!state) { dialog.innerHTML = ''; return; }
    if (state.mode === 'crop') {
      const meta = findAppearanceImage(state.imageId);
      if (!meta) { ui.imageDialog = null; dialog.innerHTML = ''; if (dialog.open) dialog.close('dismiss'); return; }
      const W = state.W;
      const H = state.H;
      const label = String(meta.label || '').trim() || '未命名立绘';
      dialog.innerHTML = `<div class="modal-card image-modal-card">
        <div class="modal-head image-modal-head">
          <div><p class="eyebrow">${esc(uiLabel('UI-IMG-CROP-EYEBROW', 'AVATAR CROP · 头像取景'))}</p><h2>${esc(uiLabel('UI-IMG-CROP-TITLE', '裁剪角色头像'))}</h2><p class="image-modal-sub">${esc(label)} · ${W}×${H}</p></div>
          <button type="button" class="icon-btn" data-action="close-image-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button>
        </div>
        <div class="modal-body image-modal-body">
          <div class="avatar-crop-wrap">
            <div class="avatar-crop-stage" id="avatarCropStage" role="application" aria-label="拖动或滚轮缩放调整头像取景">
              <img class="avatar-crop-image" id="avatarCropImage" ${imgSrcAttrs(characterImageUrl(current.id, state.imageId), ` alt="${esc(label)}" draggable="false"`)}>
              <div class="avatar-crop-mask" aria-hidden="true"></div>
            </div>
            <div class="avatar-crop-controls">
              <div class="avatar-crop-zoom-row">
                <label for="avatarCropZoom">缩放</label>
                <input id="avatarCropZoom" type="range" min="1" max="4" step="0.02" value="${state.zoom.toFixed(2)}" aria-label="头像缩放倍率">
                <output class="avatar-crop-zoom-value" id="avatarCropZoomValue" for="avatarCropZoom">${state.zoom.toFixed(2)}×</output>
              </div>
              <div class="avatar-crop-presets" role="group" aria-label="快捷构图">
                <button type="button" class="btn btn-soft btn-sm" data-action="crop-avatar-preset" data-preset="face">${esc(uiLabel('UI-IMG-FOCUS-FACE', '靠上聚焦（人脸）'))}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-action="crop-avatar-preset" data-preset="center">${esc(uiLabel('UI-IMG-CENTER', '居中'))}</button>
                <button type="button" class="btn btn-ghost btn-sm" data-action="crop-avatar-preset" data-preset="reset">${esc(uiLabel('UI-BTN-RESET', '重置'))}</button>
              </div>
              <p class="field-hint avatar-crop-hint">${esc(uiCopy('IMG-02'))}</p>
            </div>
          </div>
        </div>
        <div class="modal-foot image-modal-foot">
          <button type="button" class="btn btn-ghost" data-action="close-image-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button>
          <button type="button" class="btn btn-primary" data-action="confirm-avatar-crop">${icon('check')}${esc(uiLabel('UI-IMG-SAVE-AVATAR', '保存为头像'))}</button>
        </div>
      </div>`;
      bindAvatarCropInteractions();
      return;
    }
    const images = currentAppearanceImages();
    const index = images.findIndex(img => img && img.id === state.imageId);
    if (index < 0) { ui.imageDialog = null; dialog.innerHTML = ''; if (dialog.open) dialog.close('dismiss'); return; }
    const img = images[index];
    const label = String(img.label || '').trim() || '未命名立绘';
    const isAvatar = Boolean(current.profile && current.profile.avatarImageId === img.id);
    const metaParts = [];
    if (img.width && img.height) metaParts.push(`${img.width}×${img.height}`);
    if (img.sizeBytes) metaParts.push(formatFileSize(img.sizeBytes));
    metaParts.push(`第 ${index + 1} / ${images.length} 张`);
    dialog.innerHTML = `<div class="modal-card image-modal-card lightbox-card">
      <div class="modal-head image-modal-head">
        <div><p class="eyebrow">${esc(uiLabel('UI-IMG-GALLERY-EYEBROW', 'APPEARANCE GALLERY · 立绘图集'))}</p><h2>${esc(label)}${isAvatar ? ` <span class="avatar-star-badge inline">${icon('star')}${esc(uiLabel('UI-IMG-CURRENT-AVATAR', '当前头像'))}</span>` : ''}</h2><p class="image-modal-sub">${esc(metaParts.join(' · '))}</p></div>
        <button type="button" class="icon-btn" data-action="close-image-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button>
      </div>
      <div class="modal-body image-modal-body lightbox-body">
        <div class="lightbox-stage">
          <img class="lightbox-image" ${imgSrcAttrs(characterImageUrl(current.id, img.id), ` alt="${esc(label)}" draggable="false"`)}>
        </div>
        <div class="lightbox-meta"><span>${icon('profile')} ${esc(label)}${img.width && img.height ? ` · ${img.width}×${img.height}` : ''}</span><span>${esc(String(img.mime || '').replace('image/', '').toUpperCase())}</span></div>
      </div>
      <div class="modal-foot image-modal-foot lightbox-foot">
        <div class="lightbox-nav">
          <button type="button" class="btn btn-ghost btn-sm" data-action="lightbox-step" data-delta="-1" ${images.length < 2 ? 'disabled' : ''}>${esc(uiLabel('UI-IMG-PREV', '← 上一张'))}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="lightbox-step" data-delta="1" ${images.length < 2 ? 'disabled' : ''}>${esc(uiLabel('UI-IMG-NEXT', '下一张 →'))}</button>
        </div>
        <div class="lightbox-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="open-avatar-crop" data-image-id="${esc(img.id)}">${icon('target')}${esc(uiLabel('UI-IMG-SET-AVATAR', '设为头像（裁剪）'))}</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="delete-appearance-image" data-image-id="${esc(img.id)}">${icon('trash')}${esc(uiLabel('UI-BTN-DELETE', '删除'))}</button>
        </div>
      </div>
    </div>`;
  }

  function showImageDialog(state) {
    const dialog = ensureImageDialog();
    if (!dialog) return;
    ui.imageDialog = state;
    dialog.classList.toggle('image-modal-wide', Boolean(state && state.mode === 'lightbox'));
    renderImageDialog();
    if (!dialog.open) {
      try { if (typeof dialog.showModal === 'function') dialog.showModal(); else dialog.setAttribute('open', ''); }
      catch (error) { dialog.setAttribute('open', ''); }
    }
    if (ui.imageDialog && ui.imageDialog.mode === 'crop') {
      syncAvatarCropDom();
      requestAnimationFrame(syncAvatarCropDom);
    }
  }

  function openImageLightbox(imageId) {
    const images = currentAppearanceImages();
    if (!images.some(img => img && img.id === imageId)) return;
    showImageDialog({ mode: 'lightbox', imageId });
  }

  function openAvatarCropDialog(imageId) {
    const state = buildAvatarCropState(imageId);
    if (!state) { toast('找不到这张立绘', 'error', 3600); return; }
    showImageDialog(state);
  }

  function closeImageDialog() {
    const dialog = ensureImageDialog();
    ui.imageDialog = null;
    if (dialog) {
      if (dialog.open) dialog.close('dismiss');
      else dialog.innerHTML = '';
    }
    hideFloatingHelp();
  }

  function stepImageLightbox(delta) {
    const state = ui.imageDialog;
    if (!state || state.mode !== 'lightbox') return;
    const images = currentAppearanceImages();
    if (images.length < 2) return;
    const index = images.findIndex(img => img && img.id === state.imageId);
    const nextIndex = ((index < 0 ? 0 : index) + delta + images.length) % images.length;
    state.imageId = images[nextIndex].id;
    renderImageDialog();
  }

  let avatarCropSaving = false;
  async function confirmAvatarCrop() {
    const state = ui.imageDialog;
    if (!state || state.mode !== 'crop' || avatarCropSaving) return;
    if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法保存头像', 'error', 4200); return; }
    const meta = findAppearanceImage(state.imageId);
    if (!meta) { toast('找不到这张立绘', 'error', 3600); return; }
    const dialog = ensureImageDialog();
    const img = dialog ? $('#avatarCropImage', dialog) : null;
    let W = Math.max(1, Number(state.W) || 1);
    let H = Math.max(1, Number(state.H) || 1);
    if (img && img.naturalWidth && img.naturalHeight) { W = img.naturalWidth; H = img.naturalHeight; }
    const zoom = clampNumber(state.zoom, 1, 4);
    const clamped = clampCropOffset(state.x, state.y, W, H, zoom);
    const crop = { x: roundCropNumber(clamped.x), y: roundCropNumber(clamped.y), zoom: roundCropNumber(zoom) };
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) { toast('浏览器无法生成头像，请更换浏览器重试', 'error', 4200); return; }
    ctx.fillStyle = '#f4f0e4';
    ctx.fillRect(0, 0, 256, 256);
    ctx.save();
    ctx.beginPath();
    ctx.arc(128, 128, 128, 0, Math.PI * 2, false);
    ctx.closePath();
    ctx.clip();
    const m = cropImageMetrics(W, H, zoom);
    const drawW = m.dispW * 256;
    const drawH = m.dispH * 256;
    const drawX = (0.5 + clamped.x - m.dispW / 2) * 256;
    const drawY = (0.5 + clamped.y - m.dispH / 2) * 256;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (img && img.complete && img.naturalWidth) {
      ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, drawX, drawY, drawW, drawH);
    } else {
      try {
        const fresh = await loadImageFromSource(characterImageUrl(current.id, state.imageId));
        ctx.drawImage(fresh, 0, 0, fresh.naturalWidth || W, fresh.naturalHeight || H, drawX, drawY, drawW, drawH);
      } catch (error) { toast('立绘尚未加载完成，请稍后再保存头像', 'error', 4200); return; }
    }
    ctx.restore();
    const avatarDataUrl = canvasToBestDataUrl(canvas, 0.9);
    const charId = current.id;
    avatarCropSaving = true;
    try {
      const saved = await flushSave();
      if (!saved) { toast('当前角色尚未保存成功，暂时无法更新头像', 'error', 4600); return; }
      const response = await apiRequest(`/characters/${encodeURIComponent(charId)}/avatar`, {
        method: 'PUT',
        body: { imageId: state.imageId, avatarDataUrl, avatarCrop: crop },
      });
      applyCharacterMediaResult(response);
      closeImageDialog();
      if (current && current.id === charId) {
        updateChrome();
        renderRoute({ keepScroll: true });
      }
      toast('已更新角色头像');
    } catch (error) {
      toast('保存头像失败：' + (error && error.message ? error.message : '后端没有响应'), 'error', 5200);
    } finally {
      avatarCropSaving = false;
    }
  }

  async function clearCharacterAvatar() {
    if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法清除头像', 'error', 4200); return; }
    if (!current.profile || !current.profile.avatarImageId) { toast('当前角色还没有设置头像'); return; }
    const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-CLEAR-AVATAR-TITLE', '清除角色头像？'), text: '只会清除头像与取景记录，外貌立绘图片会保留，可稍后重新选择或裁剪。', confirmLabel: uiLabel('UI-CONFIRM-CLEAR-AVATAR-OK', '清除头像') });
    if (!ok) return;
    const charId = current.id;
    const saved = await flushSave();
    if (!saved) { toast('当前角色尚未保存成功，暂时无法清除头像', 'error', 4600); return; }
    try {
      const response = await apiRequest(`/characters/${encodeURIComponent(charId)}/avatar`, { method: 'PUT', body: { imageId: null } });
      applyCharacterMediaResult(response);
      if (ui.imageDialog) closeImageDialog();
      if (current && current.id === charId) {
        updateChrome();
        renderRoute({ keepScroll: true });
      }
      toast('已清除角色头像，立绘已保留');
    } catch (error) {
      toast('清除头像失败：' + (error && error.message ? error.message : '后端没有响应'), 'error', 5200);
    }
  }

  async function deleteAppearanceImage(imageId) {
    if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法删除图片', 'error', 4200); return; }
    const meta = findAppearanceImage(imageId);
    if (!meta) return;
    const label = String(meta.label || '').trim() || '未命名立绘';
    const isAvatar = Boolean(current.profile && current.profile.avatarImageId === imageId);
    const ok = await confirmAction({
      title: uiLabel('UI-CONFIRM-DELETE-IMAGE-TITLE', '删除这张外貌图片？'),
      text: `将删除「${label}」${isAvatar ? '；它当前正作为角色头像，删除后头像也会一并清除' : ''}。删除后无法恢复。`,
      confirmLabel: uiLabel('UI-CONFIRM-DELETE-IMAGE-OK', '删除图片'),
    });
    if (!ok) return;
    const charId = current.id;
    const saved = await flushSave();
    if (!saved) { toast('当前角色尚未保存成功，暂时无法删除图片', 'error', 4600); return; }
    try {
      const response = await apiRequest(`/characters/${encodeURIComponent(charId)}/images/${encodeURIComponent(imageId)}`, { method: 'DELETE' });
      applyCharacterMediaResult(response);
      if (ui.imageDialog) closeImageDialog();
      if (current && current.id === charId) {
        updateChrome();
        renderRoute({ keepScroll: true });
      }
      toast('已删除这张外貌图片');
    } catch (error) {
      toast('删除图片失败：' + (error && error.message ? error.message : '后端没有响应'), 'error', 5200);
    }
  }

  function isCustomAttrActive(customAttr, index) {
    if (!customAttr) return false;
    const defaultName = '自定义属性' + (index + 1);
    const name = String(customAttr.name || '').trim();
    if (name && name !== defaultName) return true;
    if (Array.isArray(customAttr.items) && customAttr.items.length > 0) return true;
    return Array.isArray(ui.revealedCustomAttrs) && ui.revealedCustomAttrs.includes(index);
  }

  function mobileDetailBar(pane, name) {
    const safeName = String(name || '').trim() || '详情';
    return `<div class="mobile-detail-bar"><button type="button" class="mobile-detail-back" data-action="mobile-pane-back" data-pane="${esc(pane)}">← 返回列表</button><span class="mobile-detail-name">${esc(safeName)}</span></div>`;
  }

  function currentSkillDetailName() {
    const row = getSelectedRow();
    if (!row) return '技能详情';
    const skill = row.skill || null;
    if (skill && String(skill.name || '').trim()) return skill.name;
    return row.owner ? '标志物法术' : '未命名技能';
  }

  function currentLibraryDetailName() {
    const item = officialLibrary.items.find(entry => entry && entry.id === ui.librarySelectedId);
    return item ? item.name : '官方技能详情';
  }

  function currentItemDetailName() {
    const item = officialItemLibrary.items.find(entry => entry && entry.id === ui.itemSelectedId);
    return item ? item.name : '官方物品详情';
  }

  function setMobilePane(pane, value, scroll = false) {
    if (pane !== 'skills' && pane !== 'library' && pane !== 'items') return;
    if (!ui.mobilePane || typeof ui.mobilePane !== 'object') ui.mobilePane = { skills: 'list', library: 'list', items: 'list' };
    const next = value === 'detail' ? 'detail' : 'list';
    ui.mobilePane[pane] = next;
    const wrap = $('.skills-workbench');
    if (wrap) {
      wrap.classList.remove('mobile-pane-list', 'mobile-pane-detail');
      wrap.classList.add('mobile-pane-' + next);
    }
    if (scroll && window.innerWidth <= 820) {
      const detailId = pane === 'skills' ? 'skillDetail' : pane === 'library' ? 'libraryDetail' : 'itemDetail';
      const target = next === 'detail' ? $('#' + detailId) : $('.skills-workbench .skill-list-panel');
      if (target) requestAnimationFrame(() => target.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    }
  }

  function resetMobileViewState() {
    ui.mobilePane = { skills: 'list', library: 'list', items: 'list' };
    ui.attrMobileTab = 'special';
    ui.traitsMobileTab = 'auto';
    ui.relationsMobileTab = 'allies';
    ui.profileMobileTab = 'appearance';
    ui.revealedCustomAttrs = [];
    if (ui.imageDialog) closeImageDialog();
    const dialog = ensureImageDialog();
    if (dialog && !dialog.open) dialog.innerHTML = '';
    ui.imageDialog = null;
  }

  function syncMobileTabs(containerSelector, activeTab) {
    $$(containerSelector).forEach(tab => {
      const on = tab.dataset.tab === activeTab;
      tab.classList.toggle('is-active', on);
      tab.setAttribute('aria-selected', on ? 'true' : 'false');
    });
  }

  function splitTags(tags) {
    return Array.from(new Set(String(tags || '').split(/[,，、;；\n]+/).map(s => s.trim()).filter(Boolean)));
  }

  function getSkillProfession(code) {
    return SKILL_PROFESSION_BY_CODE[code] || null;
  }

  function skillTags(skill) {
    const def = getSkillProfession(skill && skill.professionCode);
    if (def) {
      const tagField = def.fields.find(field => field.role === 'tags');
      return tagField ? splitTags(skill.fields && skill.fields[tagField.key]) : [];
    }
    return splitTags(skill && skill.tags);
  }

  function skillPreviewText(skill) {
    if (!skill) return '';
    const def = getSkillProfession(skill.professionCode);
    if (!def) return String(skill.effect || '');
    for (const role of ['description', 'effect']) {
      for (const field of def.fields) {
        const value = String((skill.fields && skill.fields[field.key]) || '').trim();
        if (field.role === role && value) return value;
      }
    }
    return def.fields.map(field => String((skill.fields && skill.fields[field.key]) || '').trim()).find(Boolean) || '';
  }

  function skillSearchText(skill) {
    if (!skill) return '';
    const def = getSkillProfession(skill.professionCode);
    if (!def) return [skill.name, skill.effect, skill.notes, skill.tags].join('\n').toLowerCase();
    const values = def.fields.map(field => (skill.fields && skill.fields[field.key]) || '');
    return [skill.name, skill.notes, def.name, def.skillType, ...values].join('\n').toLowerCase();
  }

  function skillCopyText(skill) {
    if (!skill) return '';
    const name = String(skill.name || '').trim() || '未命名技能';
    const def = getSkillProfession(skill.professionCode);
    if (!def) return [name, String(skill.effect || '').trim(), String(skill.notes || '').trim() ? '备注：\n' + String(skill.notes).trim() : ''].filter(Boolean).join('\n\n');
    const lines = [name, `【${def.name} · ${def.skillType}】`];
    for (const field of def.fields) {
      const value = String((skill.fields && skill.fields[field.key]) || '').trim();
      if (value) lines.push(`${field.label || field.key}：${value}`);
    }
    const personal = String(skill.notes || '').trim();
    if (personal) lines.push(`个人备注：\n${personal}`);
    return lines.join('\n');
  }

  function emptyMageSpellFields() {
    const fields = {};
    MAGE_FIELD_KEYS.forEach(key => { fields[key] = ''; });
    return fields;
  }

  function normalizeGrantedBy(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.kind === 'base') return { kind: 'base' };
    if (raw.kind === 'core' || raw.kind === 'marker') {
      const markerId = typeof raw.markerId === 'string' ? raw.markerId.trim() : '';
      if (!markerId || markerId.length > 120) return null;
      return { kind: raw.kind, markerId };
    }
    return null;
  }

  function grantedByFor(ownerKind, markerId = '') {
    if (ownerKind === 'base') return { kind: 'base' };
    if (ownerKind !== 'core' && ownerKind !== 'marker') return null;
    return normalizeGrantedBy({ kind: ownerKind, markerId: String(markerId || '').trim() });
  }

  /** 旧额外法术迁入标准技能时使用：保留 id、栏目与完整效果状态，并挂上 grantedBy。 */
  function makeMageSkill(raw, grantedBy, options = {}) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const rawId = typeof source.id === 'string' && source.id.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(source.id) ? source.id : '';
    const fields = emptyMageSpellFields();
    const src = source.fields && typeof source.fields === 'object' && !Array.isArray(source.fields) ? source.fields : {};
    MAGE_FIELD_KEYS.forEach(key => { fields[key] = String(src[key] ?? '').trim(); });
    const officialSkillId = typeof source.officialSkillId === 'string' && source.officialSkillId.trim() ? source.officialSkillId.trim().slice(0, 160) : '';
    const binding = normalizeGrantedBy(grantedBy);
    const skill = {
      id: options.keepId && rawId ? rawId : uid(options.idPrefix || 'skill'),
      name: String(source.name ?? '').trim(),
      professionCode: 'mofa',
      fields,
      notes: String(source.notes ?? ''),
      favorite: source.favorite === true,
      equipped: source.equipped !== false,
      ...(officialSkillId ? { officialSkillId } : {}),
      ...(binding ? { grantedBy: binding } : {}),
    };
    // 与普通技能共用完整效果状态：bonusEnabled / effectOverrides / manualEffects / 联动字段都稀疏保留。
    if (SKILL_TOOLS && typeof SKILL_TOOLS.normalizeEffectState === 'function') Object.assign(skill, SKILL_TOOLS.normalizeEffectState(source) || {});
    return skill;
  }

  function grantedSkillOwner(c, skill) {
    if (!skill || !skill.grantedBy) return null;
    const binding = normalizeGrantedBy(skill.grantedBy);
    if (!binding) return null;
    if (binding.kind === 'base') return { kind: 'base', markerId: '', ownerName: '法术基盘底板', ownerActive: true, marker: null };
    const settings = c && c.skillSettings && typeof c.skillSettings === 'object' ? c.skillSettings : {};
    if (binding.kind === 'core') {
      const core = settings.magicCore;
      if (!core) return null;
      return { kind: 'core', markerId: core.id, ownerName: core.name || '核心标志物', ownerActive: true, marker: core };
    }
    const markers = Array.isArray(settings.magicMarkers) ? settings.magicMarkers : [];
    const marker = markers.find(item => item && item.id === binding.markerId) || null;
    if (!marker) return null;
    return { kind: 'marker', markerId: marker.id, ownerName: marker.name || '未命名标志物', ownerActive: marker.equipped !== false, marker };
  }

  function skillsGrantedBy(c, kind, markerId = '') {
    return ((c && c.skills) || []).filter(skill => {
      const binding = normalizeGrantedBy(skill && skill.grantedBy);
      if (!binding || binding.kind !== kind) return false;
      return kind === 'base' || !markerId || binding.markerId === markerId;
    });
  }

  function unbindSkillsFor(c, kind, markerId = '') {
    let count = 0;
    ((c && c.skills) || []).forEach(skill => {
      const binding = normalizeGrantedBy(skill && skill.grantedBy);
      if (!binding || binding.kind !== kind) return;
      if (kind !== 'base' && markerId && binding.markerId !== markerId) return;
      delete skill.grantedBy;
      skill.equipped = false;
      count += 1;
    });
    return count;
  }

  function normalizeMarkerEnhancement(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
      id: typeof raw.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw.id) && raw.id.length <= 120 ? raw.id : uid('enh'),
      kind: MAGIC_TOOLS.normalizeEnhancementKind(raw.kind),
      target: String(raw.target ?? ''),
      effect: String(raw.effect ?? ''),
    };
  }

  function normalizeMarker(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    return {
      id: typeof raw.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(raw.id) && raw.id.length <= 120 ? raw.id : uid('marker'),
      name: String(raw.name ?? ''),
      quality: String(raw.quality ?? ''),
      description: String(raw.description ?? ''),
      equipped: raw.equipped !== false,
      addedSpells: [],
      enhancements: Array.isArray(raw.enhancements) ? raw.enhancements.map(normalizeMarkerEnhancement).filter(Boolean) : [],
      notes: String(raw.notes ?? ''),
      ...(typeof raw.officialItemId === 'string' && raw.officialItemId ? { officialItemId: raw.officialItemId.slice(0, 160) } : {}),
    };
  }

  function normalizeSkillSettings(raw) {
    const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const allowedMagic = MAGIC_BASES.map(base => base.code);
    const magicCore = normalizeMarker(src.magicCore);
    if (magicCore) magicCore.equipped = true;
    return {
      magicBase: allowedMagic.includes(src.magicBase) ? src.magicBase : (MAGIC_BASE_BY_CODE.other ? 'other' : (allowedMagic[0] || '')),
      terminalSlots: Number.isInteger(src.terminalSlots) && src.terminalSlots >= 0 && src.terminalSlots <= 99 ? src.terminalSlots : null,
      magicBonus: Number.isInteger(src.magicBonus) && src.magicBonus >= 0 && src.magicBonus <= 99 ? src.magicBonus : null,
      magicBaseSpells: [],
      magicCore,
      magicMarkers: Array.isArray(src.magicMarkers) ? src.magicMarkers.map(normalizeMarker).filter(Boolean) : [],
    };
  }

  function getMagicBase(settings) {
    const code = settings && settings.magicBase;
    return MAGIC_BASE_BY_CODE[code] || MAGIC_BASE_BY_CODE.other || { code: 'other', label: '其他 / 未定底板', bonus: 0 };
  }

  /** Effective extra spell slots from the base. null falls back to the common preset for backward compatibility. */
  function magicBonusFor(c) {
    const settings = normalizeSkillSettings(c && c.skillSettings);
    if (Number.isInteger(settings.magicBonus)) return Math.max(0, settings.magicBonus);
    return Math.max(0, num(getMagicBase(settings).bonus));
  }

  function magicBonusIsManual(c) {
    const settings = normalizeSkillSettings(c && c.skillSettings);
    return Number.isInteger(settings.magicBonus);
  }

  /** Ordinary equipped markers: rulebook cap 5; 解构学派 Lv.9 高等基盘构造学 raises it to 7. */
  function magicMarkerCapacityFor(c) {
    if (!c || !c.profile || c.profile.cls !== '魔法师') return 5;
    return classSkillLevel(c, '魔法师') >= 9 && c.profile.subclass === '解构学派' ? 7 : 5;
  }

  function equippedMarkerCount(c) {
    const settings = normalizeSkillSettings(c && c.skillSettings);
    return settings.magicMarkers.filter(marker => marker.equipped !== false).length;
  }

  function officialSkillById(id) {
    return id ? (officialLibrary.items.find(item => item.id === id) || null) : null;
  }

  /** Every recorded marker effect with its owner and whether that owner is currently active. */
  function allMarkerEnhancementRows(c) {
    const settings = normalizeSkillSettings(c && c.skillSettings);
    const rows = [];
    if (settings.magicCore) {
      const core = settings.magicCore;
      core.enhancements.forEach(enhancement => rows.push({ ...enhancement, ownerKind: 'core', ownerId: core.id, ownerName: core.name.trim() || '核心标志物', ownerActive: true }));
    }
    settings.magicMarkers.forEach(marker => {
      const ownerActive = marker.equipped !== false;
      marker.enhancements.forEach(enhancement => rows.push({ ...enhancement, ownerKind: 'marker', ownerId: marker.id, ownerName: marker.name.trim() || '未命名标志物', ownerActive }));
    });
    return rows;
  }

  /** Effects currently active on spells: core always, ordinary markers only while loaded; unclassified rows never match. */
  function activeMarkerEnhancements(c) {
    return allMarkerEnhancementRows(c).filter(row => row.ownerActive && MARKER_ENHANCEMENT_KINDS.includes(row.kind));
  }

  function grantEffectsForSkill(skill, owner, c = current) {
    if (!skill || !owner || owner.kind === 'base') return [];
    return allMarkerEnhancementRows(c).filter(row => row.kind === 'grant' && row.ownerKind === owner.kind && row.ownerId === owner.markerId);
  }

  /** Set the mage's extra spell slots from a player-entered integer. Blank restores the common base preset. */
  function applyMagicBonus(value) {
    const active = countEquippedSkills(current, 'mofa');
    let raw;
    let bonus;
    if (value === null || value === undefined || value === '') {
      const probe = clone(current);
      probe.skillSettings.magicBonus = null;
      raw = null;
      bonus = magicBonusFor(probe);
    } else {
      const n = Number(value);
      if (!Number.isFinite(n)) return null;
      bonus = Math.max(0, Math.min(99, Math.trunc(n)));
      raw = bonus;
    }
    const cap = classSkillLevel(current, '魔法师') + bonus;
    if (cap < active) {
      toast(uiCopyLine('MAG-17', 0, { 请求值: bonus, 新上限: Math.max(0, cap), 已装配: active }), 'error', 5400);
      const input = $('#magicBonusInput');
      if (input) input.value = String(magicBonusFor(current));
      return null;
    }
    current.skillSettings.magicBonus = raw;
    markChanged();
    renderRoute({ keepScroll: true });
    return { bonus, manual: raw !== null };
  }

  function classSkillLevel(c, expectedClass) {
    if (!c || !c.profile || c.profile.cls !== expectedClass) return 0;
    return Math.max(0, Math.floor(parseLevel(c.profile.level)));
  }

  function skillCategoryOf(skill) {
    return skill && skill.professionCode === 'yineng' && skill.skillCategory === 'exclusive' ? 'exclusive' : 'general';
  }

  function parseSkillCostText(raw, kind = 'contract') {
    const out = { sp: 0, hp: 0, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] };
    const text = String(raw ?? '').replace(/\r/g, '').replace(/，/g, ',').replace(/；/g, ';').replace(/：/g, ':').replace(/\u3000/g, ' ');
    const pieces = text.split(/[\n,;]+/).map(piece => piece.trim()).filter(Boolean);
    const reValueFirst = new RegExp('^(\\d+(?:\\.\\d+)?)(?:点)?(' + COST_UNITS.join('|') + ')$');
    const reUnitFirst = new RegExp('^(' + COST_UNITS.join('|') + '):?(\\d+(?:\\.\\d+)?)(?:点)?$');
    for (const piece of pieces) {
      let s = piece.replace(/\s+/g, '');
      if (!s || /^(无|无代价|0|零|-|—)$/.test(s)) continue;
      let variable = false;
      if (/^(最多|至多|最高)/.test(s)) { variable = true; s = s.replace(/^(最多|至多|最高)(?:可|为|能)?/, ''); }
      let amount = null;
      let unit = null;
      let match = null;
      if ((match = s.match(reValueFirst))) { amount = Number(match[1]); unit = match[2]; }
      else if ((match = s.match(reUnitFirst))) { unit = match[1]; amount = Number(match[2]); }
      else if (kind === 'forge' && /^\d+(?:\.\d+)?$/.test(s)) { amount = Number(s); unit = '魂力'; }
      if (amount === null || !Number.isFinite(amount) || amount < 0) { out.unknown.push(piece); continue; }
      if (variable) {
        if (kind === 'contract' && SPIRIT_COST_UNITS.has(unit)) out.spVariableMax += amount;
        else if (kind === 'contract' && LIFE_COST_UNITS.has(unit)) out.hpVariableMax += amount;
        else out.unknown.push(piece);
        continue;
      }
      if (SPIRIT_COST_UNITS.has(unit)) out.sp += amount;
      else if (LIFE_COST_UNITS.has(unit)) out.hp += amount;
      else if (ATTR_COST_UNITS[unit]) out.attributes[ATTR_COST_UNITS[unit]] = (out.attributes[ATTR_COST_UNITS[unit]] || 0) + amount;
      else out.unknown.push(piece);
    }
    return out;
  }

  function analyzeSkillCosts(c) {
    const result = {
      sp: 0, hp: 0, attributePenalties: {},
      groups: { contract: { sp: 0, hp: 0 }, forge: { sp: 0, hp: 0 } }, unknown: [],
    };
    for (const skill of ((c && c.skills) || [])) {
      if (!skill || typeof skill !== 'object') continue;
      const fields = skill.fields && typeof skill.fields === 'object' ? skill.fields : {};
      if (skill.professionCode === 'qiyue') {
        const parsed = parseSkillCostText(fields['代偿'], 'contract');
        const choiceRaw = Number(skill.costChoice);
        const chosen = Math.min(parsed.spVariableMax + parsed.hpVariableMax, Number.isFinite(choiceRaw) && choiceRaw > 0 ? choiceRaw : 0);
        const chosenSp = Math.min(chosen, parsed.spVariableMax);
        const chosenHp = Math.min(chosen - chosenSp, parsed.hpVariableMax);
        const spirit = parsed.sp + chosenSp;
        const life = parsed.hp + chosenHp;
        result.sp += spirit; result.hp += life;
        result.groups.contract.sp += spirit; result.groups.contract.hp += life;
        for (const [key, amount] of Object.entries(parsed.attributes)) result.attributePenalties[key] = (result.attributePenalties[key] || 0) + amount;
        if (parsed.unknown.length) result.unknown.push({ skillId: skill.id, skillName: skill.name, field: '代偿', parts: parsed.unknown });
      } else if (skill.professionCode === 'miqi') {
        const parsed = parseSkillCostText(fields['铸造魂力'], 'forge');
        result.sp += parsed.sp; result.hp += parsed.hp;
        result.groups.forge.sp += parsed.sp; result.groups.forge.hp += parsed.hp;
        for (const [key, amount] of Object.entries(parsed.attributes)) result.attributePenalties[key] = (result.attributePenalties[key] || 0) + amount;
        if (parsed.unknown.length) result.unknown.push({ skillId: skill.id, skillName: skill.name, field: '铸造魂力', parts: parsed.unknown });
      }
    }
    result.sp = round(result.sp); result.hp = round(result.hp);
    for (const key of Object.keys(result.attributePenalties)) result.attributePenalties[key] = round(result.attributePenalties[key]);
    for (const group of Object.values(result.groups)) { group.sp = round(group.sp); group.hp = round(group.hp); }
    return result;
  }

  function equipCapacityFor(c, professionCode, category = 'general') {
    const def = getSkillProfession(professionCode);
    if (!def) return null;
    const level = classSkillLevel(c, def.name);
    const settings = normalizeSkillSettings(c && c.skillSettings);
    if (professionCode === 'wuzhe') return level;
    if (professionCode === 'mofa') return Math.max(0, level + magicBonusFor(c));
    if (professionCode === 'keji') {
      if (level < Number(TERMINAL_MECH.minLevel)) return 0;
      return Number.isInteger(settings.terminalSlots) ? Math.max(0, settings.terminalSlots) : Math.max(0, Number(TERMINAL_MECH.defaultSlots) || 4);
    }
    if (professionCode === 'yineng') {
      if (category === 'exclusive') return level >= 3 ? Math.floor(level / 2) : 0;
      return level >= 4 ? Math.floor(level / 2) : 0;
    }
    return null;
  }

  function countEquippedSkills(c, professionCode, category = 'general') {
    return ((c && c.skills) || []).filter(skill => skill && skill.professionCode === professionCode && !skill.grantedBy
      && (professionCode !== 'yineng' || skillCategoryOf(skill) === category)
      && (category === 'exclusive' || skill.equipped !== false)).length;
  }

  function countSkillsByProfession(c, professionCode, category = null) {
    return ((c && c.skills) || []).filter(skill => skill && skill.professionCode === professionCode && (!category || skillCategoryOf(skill) === category)).length;
  }

  function exclusiveCountFor(c) {
    return countSkillsByProfession(c, 'yineng', 'exclusive');
  }

  function autoEquipForNewSkill(c, skill) {
    if (skill && skill.grantedBy) return true;
    if (!skill || !skill.professionCode) return true;
    if (!['wuzhe', 'mofa', 'keji', 'yineng'].includes(skill.professionCode)) return true;
    const def = getSkillProfession(skill.professionCode);
    if (!def || !c || !c.profile || c.profile.cls !== def.name) return true;
    const category = skill.professionCode === 'yineng' ? skillCategoryOf(skill) : 'general';
    if (category === 'exclusive') return true;
    const capacity = equipCapacityFor(c, skill.professionCode, category);
    return capacity !== null && countEquippedSkills(c, skill.professionCode, category) < capacity;
  }

  function skillEquipState(c, skill) {
    const owner = grantedSkillOwner(c, skill);
    if (owner) {
      const pinned = skill.equipped !== false;
      const active = owner.ownerActive && pinned;
      return { key: 'granted', label: !owner.ownerActive ? '不可用' : (active ? '已置顶' : '未置顶'), active, toggle: false, owner };
    }
    if (!skill || !skill.professionCode) return { key: 'legacy', label: '旧版自由格式', active: true, toggle: false };
    const def = getSkillProfession(skill.professionCode);
    if (!def) return { key: 'legacy', label: '旧版自由格式', active: true, toggle: false };
    if (!c || !c.profile || c.profile.cls !== def.name) return { key: 'nonclass', label: '非本职', active: false, toggle: false };
    if (def.code === 'yineng' && skillCategoryOf(skill) === 'exclusive') return { key: 'exclusive', label: '专属 · 持有', active: true, toggle: false };
    if (['wuzhe', 'mofa', 'keji', 'yineng'].includes(def.code)) {
      const equipped = skill.equipped !== false;
      return { key: equipped ? 'equipped' : 'unequipped', label: equipped ? '已装配' : '未装配', active: equipped, toggle: true };
    }
    if (def.code === 'qiyue') return { key: 'contract', label: '', active: true, toggle: false };
    if (def.code === 'miqi') return { key: 'soul', label: '', active: true, toggle: false };
    return { key: 'other', label: '', active: true, toggle: false };
  }

  function searchTerms(query) {
    return String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function escapeRegExp(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function formatWhen(ts) {
    if (!ts) return '';
    const date = new Date(Number(ts));
    if (Number.isNaN(date.getTime())) return '';
    const now = new Date();
    const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
    if (sameDay) return '今天 ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' }) + ' ' + date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function formatClock(ts) {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }

  function knowledgeLevelText(value) {
    const text = String(value ?? '').trim();
    if (!text) return '—';
    return /^\d+$/.test(text) ? 'Lv.' + text : text;
  }

  function chipsRow(values, cls = '') {
    return `<div class="chips-row">${values.map(v => `<span class="chip ${cls}">${esc(v)}</span>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------------
  // Character model & persistence
  // ------------------------------------------------------------------------

  function emptyProfile(name) {
    return {
      name: name || '未命名角色',
      player: '',
      gender: '',
      race: '',
      age: '',
      origin: '',
      cls: '',
      subclass: '',
      level: null,
      role1: '',
      role2: '',
      appearance: '',
      background: '',
    };
  }

  function normalizePairedItems(value, prefix = 'it') {
    if (!Array.isArray(value)) return [];
    return value.filter(v => v && typeof v === 'object').map(v => {
      const item = { id: typeof v.id === 'string' && v.id ? v.id : uid(prefix), name: String(v.name ?? ''), value: num(v.value) };
      if (v.auto === true) {
        item.auto = true;
      } else {
        const formula = FORMULA.normalizeFormula(v.formula);
        if (formula) item.formula = formula;
      }
      return item;
    });
  }

  function normalizeRecordItems(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(v => v && typeof v === 'object').map(v => {
      const linkageTargets = typeof v.linkageTargets === 'string' ? v.linkageTargets.trim().slice(0, 300) : '';
      return {
        id: typeof v.id === 'string' && v.id ? v.id : uid('rec'),
        name: String(v.name ?? ''),
        effect: String(v.effect ?? ''),
        note: String(v.note ?? ''),
        ...(v.refId ? { refId: String(v.refId) } : {}),
        ...(linkageTargets ? { linkageTargets } : {}),
      };
    });
  }

  function createBlank(name = '未命名角色') {
    const now = Date.now();
    const blank = {
      app: APP_ID,
      schema: 1,
      id: uid('char'),
      createdAt: now,
      updatedAt: now,
      talentGrowth: { cls: '', baseLevel: 1, choices: [] },
      currentHp: null,
      currentSp: null,
      currentIntelligence: null,
      currentQi: null,
      profile: emptyProfile(name),
      journal: [],
      attributes: {},
      extraHp: [],
      extraSp: [],
      extraQi: [],
      special: {},
      customAttrs: [],
      knowledge: [],
      skills: [],
      skillSettings: normalizeSkillSettings(null),
      classCore: { description: '' },
      customTraits: [],
      featureNotes: {},
      itemFormats: [],
      starterGear: ITEM_TOOLS.defaultStarterGear(),
      classGear: ITEM_TOOLS.defaultClassGear(),
      inventory: { backpack: [], warehouse: [] },
      resources: [],
      relations: { allies: [], grudges: [] },
    };
    ATTR_DEFS.forEach(def => {
      blank.attributes[def.key] = {
        talentItems: [{ id: uid('talent'), name: '初始' + def.label, value: 0, fixed: true }],
        extraItems: [],
      };
    });
    SPECIAL_KEYS.forEach(key => { blank.special[key] = []; });
    for (let i = 0; i < 7; i += 1) blank.customAttrs.push({ name: '自定义属性' + (i + 1), items: [] });
    blank.resources = RESOURCE_DEFS.map(def => ({ id: def.id, name: def.name, entries: [] }));
    return blank;
  }

  function normalizeCharacter(raw) {
    const base = createBlank((raw && raw.profile && typeof raw.profile.name === 'string' && raw.profile.name.trim()) || '未命名角色');
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
    const c = base;
    c.id = typeof raw.id === 'string' && raw.id ? raw.id : base.id;
    c.createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : base.createdAt;
    c.updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : base.updatedAt;
    c.profile = { ...emptyProfile(c.profile.name), ...(raw.profile && typeof raw.profile === 'object' ? raw.profile : {}) };
    for (const key of ['name', 'player', 'gender', 'race', 'age', 'origin', 'cls', 'subclass', 'role1', 'role2', 'appearance', 'background']) {
      c.profile[key] = String(c.profile[key] ?? '');
    }
    c.profile.level = raw.profile && raw.profile.level !== null && raw.profile.level !== '' && raw.profile.level !== undefined && Number.isFinite(Number(raw.profile.level))
      ? Number(raw.profile.level) : null;
    // 立绘与头像元数据稀疏保存：无值时不挂键，与后端 normalizeCharacter 保持一致。
    delete c.profile.appearanceImages;
    delete c.profile.avatarImageId;
    delete c.profile.avatarCrop;
    delete c.profile.avatarUpdatedAt;
    const rawProfile = raw.profile && typeof raw.profile === 'object' ? raw.profile : {};
    const appearanceImages = normalizeAppearanceImages(rawProfile.appearanceImages);
    if (appearanceImages.length) c.profile.appearanceImages = appearanceImages;
    if (isSafeImageId(rawProfile.avatarImageId)) c.profile.avatarImageId = rawProfile.avatarImageId;
    const avatarCrop = normalizeAvatarCropValue(rawProfile.avatarCrop);
    if (avatarCrop) c.profile.avatarCrop = avatarCrop;
    const rawAvatarUpdatedAt = rawProfile.avatarUpdatedAt;
    if (typeof rawAvatarUpdatedAt === 'number' || (typeof rawAvatarUpdatedAt === 'string' && rawAvatarUpdatedAt.trim() !== '')) {
      const parsedAvatarUpdatedAt = Number(rawAvatarUpdatedAt);
      if (Number.isFinite(parsedAvatarUpdatedAt) && parsedAvatarUpdatedAt > 0) c.profile.avatarUpdatedAt = Math.floor(parsedAvatarUpdatedAt);
    }
    // 联动缩略描述自定义：稀疏保存，空对象不挂键，与后端 normalizeLinkageSummaries 保持一致。
    delete c.linkageSummaries;
    const rawLinkageSummaries = raw.linkageSummaries && typeof raw.linkageSummaries === 'object' && !Array.isArray(raw.linkageSummaries) ? raw.linkageSummaries : null;
    if (rawLinkageSummaries) {
      const linkageSummaries = {};
      let linkageSummaryCount = 0;
      for (const [rawKey, rawValue] of Object.entries(rawLinkageSummaries)) {
        if (linkageSummaryCount >= 200) break;
        if (typeof rawValue !== 'string') continue;
        const summaryKey = rawKey.trim();
        const summaryValue = rawValue.trim();
        if (!summaryKey || summaryKey.length > 200) continue;
        if (!summaryValue || summaryValue.length > 160) continue;
        if (Object.prototype.hasOwnProperty.call(linkageSummaries, summaryKey)) continue;
        linkageSummaries[summaryKey] = summaryValue;
        linkageSummaryCount += 1;
      }
      if (linkageSummaryCount > 0) c.linkageSummaries = linkageSummaries;
    }
    c.skillSettings = normalizeSkillSettings(raw.skillSettings);
    c.itemFormats = Array.isArray(raw.itemFormats) ? raw.itemFormats.map(v => ITEM_TOOLS.normalizeCustomItemFormat(v, uid)).filter(Boolean) : [];
    c.starterGear = ITEM_TOOLS.normalizeStarterGear(raw.starterGear);
    c.classGear = ITEM_TOOLS.normalizeClassGear(raw.classGear, uid);
    // 旧存档没有记账状态时以当前职业/等级为起点，不追溯补发；当前值默认 null（未消耗，跟随上限）。
    c.talentGrowth = normalizeTalentGrowth(raw.talentGrowth, c.profile);
    c.currentHp = normalizeCurrentVital(raw.currentHp);
    c.currentSp = normalizeCurrentVital(raw.currentSp);
    c.currentIntelligence = normalizeCurrentVital(raw.currentIntelligence);
    c.currentQi = normalizeCurrentVital(raw.currentQi);

    c.journal = Array.isArray(raw.journal) ? raw.journal.filter(v => v && typeof v === 'object').map(v => ({ id: v.id || uid('journal'), event: String(v.event ?? ''), gain: String(v.gain ?? '') })) : [];

    c.attributes = {};
    ATTR_DEFS.forEach(def => {
      const src = raw.attributes && typeof raw.attributes === 'object' ? raw.attributes[def.key] : null;
      const talentItems = src && Array.isArray(src.talentItems) ? src.talentItems.filter(v => v && typeof v === 'object').map(v => {
        const item = {
          id: v.id || uid('talent'),
          name: String(v.name ?? ''),
          value: num(v.value),
          fixed: Boolean(v.fixed),
          ...(v.auto === true ? { auto: true } : {}),
        };
        const formula = v.auto === true ? null : FORMULA.normalizeFormula(v.formula);
        if (formula) item.formula = formula;
        return item;
      }) : [];
      c.attributes[def.key] = {
        talentItems: talentItems.length ? talentItems : base.attributes[def.key].talentItems,
        extraItems: src && Array.isArray(src.extraItems) ? src.extraItems.filter(v => v && typeof v === 'object').map(v => {
          const item = { id: v.id || uid('attr'), name: String(v.name ?? ''), value: num(v.value) };
          if (v.auto === true) item.auto = true;
          else {
            const formula = FORMULA.normalizeFormula(v.formula);
            if (formula) item.formula = formula;
          }
          return item;
        }) : [],
      };
    });

    c.extraHp = normalizePairedItems(raw.extraHp, 'extra');
    c.extraSp = normalizePairedItems(raw.extraSp, 'extra');
    c.extraQi = normalizePairedItems(raw.extraQi, 'extra');

    c.special = {};
    SPECIAL_KEYS.forEach(key => {
      c.special[key] = normalizePairedItems(raw.special && typeof raw.special === 'object' ? raw.special[key] : [], 'stat');
    });

    c.customAttrs = [];
    for (let i = 0; i < 7; i += 1) {
      const src = Array.isArray(raw.customAttrs) ? raw.customAttrs[i] : null;
      c.customAttrs.push({
        name: src && typeof src.name === 'string' && src.name.trim() ? src.name : '自定义属性' + (i + 1),
        items: src ? normalizePairedItems(src.items, 'stat') : [],
      });
    }

    c.knowledge = Array.isArray(raw.knowledge) ? raw.knowledge.filter(v => v && typeof v === 'object').map(v => ({
      id: v.id || uid('knowledge'),
      name: String(v.name ?? ''),
      level: String(v.level ?? ''),
      proficiency: num(v.proficiency),
    })) : [];

    c.skills = Array.isArray(raw.skills) ? raw.skills.filter(v => v && typeof v === 'object' && getSkillProfession(v.professionCode)).map(v => {
      const def = getSkillProfession(v.professionCode);
      if (def) {
        const src = v.fields && typeof v.fields === 'object' ? v.fields : {};
        const fields = {};
        def.fields.forEach(field => { fields[field.key] = String(src[field.key] ?? ''); });
        const grantedBy = normalizeGrantedBy(v.grantedBy);
        return {
          id: v.id || uid('skill'),
          name: String(v.name ?? ''),
          professionCode: def.code,
          fields,
          notes: String(v.notes ?? ''),
          favorite: Boolean(v.favorite),
          equipped: v.equipped !== false,
          ...(def.code === 'yineng' ? { skillCategory: v.skillCategory === 'exclusive' ? 'exclusive' : 'general' } : {}),
          ...(v.costChoice !== undefined && v.costChoice !== null && v.costChoice !== '' && Number.isFinite(Number(v.costChoice)) && Number(v.costChoice) >= 0 ? { costChoice: Number(v.costChoice) } : {}),
          ...(typeof v.officialSkillId === 'string' && v.officialSkillId ? { officialSkillId: v.officialSkillId } : {}),
          ...(grantedBy ? { grantedBy } : {}),
          ...(SKILL_TOOLS.normalizeEffectState ? SKILL_TOOLS.normalizeEffectState(v) : {}),
        };
      }
      return null;
    }) : [];

    // 旧卡无损迁移：历史 magicBaseSpells / magicCore.addedSpells / magicMarkers[].addedSpells
    // 统一转成标准 mofa 技能并挂 grantedBy；随后旧数组恒为空。
    const rawSettings = raw.skillSettings && typeof raw.skillSettings === 'object' && !Array.isArray(raw.skillSettings) ? raw.skillSettings : {};
    const migrateLegacyGrant = (rawGrant, grantedBy) => {
      if (!rawGrant || typeof rawGrant !== 'object' || Array.isArray(rawGrant)) return;
      const skill = makeMageSkill(rawGrant, grantedBy, { keepId: true, idPrefix: 'grant' });
      if (!skill) return;
      const existing = c.skills.find(item => item.id === skill.id);
      if (existing) {
        if (!existing.grantedBy) existing.grantedBy = skill.grantedBy;
        return;
      }
      c.skills.push(skill);
    };
    for (const grant of Array.isArray(rawSettings.magicBaseSpells) ? rawSettings.magicBaseSpells : []) {
      migrateLegacyGrant(grant, { kind: 'base' });
    }
    if (c.skillSettings.magicCore && rawSettings.magicCore && typeof rawSettings.magicCore === 'object' && !Array.isArray(rawSettings.magicCore)) {
      for (const grant of Array.isArray(rawSettings.magicCore.addedSpells) ? rawSettings.magicCore.addedSpells : []) {
        migrateLegacyGrant(grant, { kind: 'core', markerId: c.skillSettings.magicCore.id });
      }
    }
    const rawMarkers = Array.isArray(rawSettings.magicMarkers) ? rawSettings.magicMarkers.filter(v => v && typeof v === 'object' && !Array.isArray(v)) : [];
    const markerCount = Math.min(rawMarkers.length, c.skillSettings.magicMarkers.length);
    for (let i = 0; i < markerCount; i += 1) {
      const marker = c.skillSettings.magicMarkers[i];
      for (const grant of Array.isArray(rawMarkers[i].addedSpells) ? rawMarkers[i].addedSpells : []) {
        migrateLegacyGrant(grant, { kind: 'marker', markerId: marker.id });
      }
    }
    c.skillSettings.magicBaseSpells = [];
    if (c.skillSettings.magicCore) c.skillSettings.magicCore.addedSpells = [];
    for (const marker of c.skillSettings.magicMarkers) marker.addedSpells = [];

    // 归属校验：失效的标志物/核心绑定自动解绑为普通未装配技能，技能与笔记始终保留。
    for (const skill of c.skills) {
      if (!skill.grantedBy) continue;
      const binding = normalizeGrantedBy(skill.grantedBy);
      if (!binding) { delete skill.grantedBy; skill.equipped = false; continue; }
      if (binding.kind === 'base') { skill.grantedBy = { kind: 'base' }; continue; }
      if (binding.kind === 'core') {
        if (c.skillSettings.magicCore) skill.grantedBy = { kind: 'core', markerId: c.skillSettings.magicCore.id };
        else { delete skill.grantedBy; skill.equipped = false; }
        continue;
      }
      if (c.skillSettings.magicMarkers.some(marker => marker.id === binding.markerId)) {
        skill.grantedBy = { kind: 'marker', markerId: binding.markerId };
      } else {
        delete skill.grantedBy;
        skill.equipped = false;
      }
    }

    c.classCore = { description: String(raw.classCore && typeof raw.classCore === 'object' ? (raw.classCore.description ?? '') : '') };
    c.customTraits = normalizeRecordItems(raw.customTraits);
    c.featureNotes = {};
    if (raw.featureNotes && typeof raw.featureNotes === 'object') {
      Object.entries(raw.featureNotes).forEach(([key, value]) => { if (typeof value === 'string') c.featureNotes[key] = value; });
    }

    c.inventory = { backpack: [], warehouse: [] };
    for (const kind of ['backpack', 'warehouse']) {
      const list = raw.inventory && typeof raw.inventory === 'object' ? raw.inventory[kind] : null;
      c.inventory[kind] = Array.isArray(list) ? list.filter(v => v && typeof v === 'object').map(v => ITEM_TOOLS.normalizeInventoryItem(v, uid)) : [];
    }

    c.resources = RESOURCE_DEFS.map(def => {
      const src = Array.isArray(raw.resources) ? raw.resources.find(r => r && r.id === def.id) : null;
      return {
        id: def.id,
        name: def.custom ? String((src && src.name) || def.name) : def.name,
        entries: src && Array.isArray(src.entries) ? src.entries.filter(v => v && typeof v === 'object').map(v => ({
          id: v.id || uid('entry'),
          label: String(v.label ?? ''),
          amount: num(v.amount),
        })) : [],
      };
    });

    c.relations = { allies: [], grudges: [] };
    for (const kind of ['allies', 'grudges']) {
      const list = raw.relations && typeof raw.relations === 'object' ? raw.relations[kind] : null;
      c.relations[kind] = Array.isArray(list) ? list.filter(v => v && typeof v === 'object').map(v => ({
        id: v.id || uid('relation'),
        name: String(v.name ?? ''),
        relation: String(v.relation ?? ''),
        summary: String(v.summary ?? ''),
      })) : [];
    }
    reconcileTalentGrowth(c);
    reconcileKnowledgeGrowth(c);
    return c;
  }

  // The backend is the single source of truth. We start in a loading state and
  // fill `store` from /characters?full=1 in init().
  let store = { version: 1, activeId: '', characters: [] };
  let current = createBlank('未命名角色');
  let saveTimer = null;
  let saveMode = 'idle';
  let lastSaveError = '';
  let saveVersion = 0;
  let serverSavePromise = null;
  let serverSaveQueued = false;
  const serverRevisions = new Map();

  async function apiRequest(path, { method = 'GET', body, keepalive = false } = {}) {
    let response;
    const init = { method, headers: {} };
    if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
    if (keepalive) init.keepalive = true;
    try { response = await fetch(API_BASE + path, init); }
    catch (error) { const failure = new Error(isNativeLocal() ? '无法读取本机角色数据' : '无法连接后端服务，请确认后端正在运行'); failure.code = 'network_error'; throw failure; }
    let payload = null;
    const text = await response.text();
    if (text) { try { payload = JSON.parse(text); } catch (error) { /* non-JSON response */ } }
    if (!response.ok) {
      const info = payload && payload.error ? payload.error : {};
      const failure = new Error(info.message || `后端请求失败（HTTP ${response.status}）`);
      failure.status = response.status;
      failure.code = info.code || 'http_error';
      failure.details = info;
      throw failure;
    }
    return payload;
  }

  function setSaveState(mode) {
    saveMode = mode;
    const chip = $('#saveChip');
    const text = $('#saveText');
    const topStatus = $('#topSaveStatus');
    const topLabel = $('#topSaveLabel');
    if (topStatus) {
      topStatus.classList.toggle('is-saving', mode === 'saving');
      topStatus.classList.toggle('is-error', mode === 'error');
      topStatus.classList.toggle('is-saved', mode === 'saved');
      const topText = mode === 'saving' ? '保存中' : mode === 'error' ? '保存失败' : mode === 'saved' ? '已保存' : '保存状态';
      if (topLabel) topLabel.textContent = topText;
      topStatus.title = mode === 'error' ? (lastSaveError || uiCopy('XC-13')) : topText;
    }
    if (!chip || !text) return;
    chip.classList.toggle('saving', mode === 'saving');
    chip.classList.toggle('error', mode === 'error');
    if (!RUNTIME.ready) { chip.classList.remove('saving', 'error'); text.textContent = isNativeLocal() ? '正在打开本机数据…' : '正在连接后端…'; return; }
    if (mode === 'saving') text.textContent = isNativeLocal() ? '正在保存到本机…' : '正在同步到后端…';
    else if (mode === 'saved') text.textContent = (isNativeLocal() ? '已保存到本机 ' : '已保存 ') + formatClock(RUNTIME.lastSavedAt || current.updatedAt || Date.now());
    else if (mode === 'error') text.textContent = uiCopy('XC-13');
  }

  function rememberActiveId() {
    try { localStorage.setItem(SERVER_ACTIVE_KEY, current.id); } catch (error) { /* UI preference is optional */ }
  }

  function describeSaveError(error) {
    if (error && error.code === 'revision_conflict') return uiCopy('XC-11');
    if (error && error.code === 'not_found') return uiCopy('XC-12');
    return (isNativeLocal() ? '保存到本机失败：' : '同步到后端失败：') + (error && error.message ? error.message : '网络错误');
  }

  async function flushServerSave({ keepalive = false } = {}) {
    if (serverSavePromise) { serverSaveQueued = true; return serverSavePromise; }
    const loop = async () => {
      let allOk = true;
      while (RUNTIME.ready) {
        serverSaveQueued = false;
        const target = current;
        const sentVersion = saveVersion;
        const snapshot = clone(target);
        const baseRevision = serverRevisions.get(target.id) || 0;
        setSaveState('saving');
        try {
          const response = await apiRequest(`/characters/${encodeURIComponent(target.id)}`, { method: 'PUT', body: { character: snapshot, baseRevision }, keepalive });
          serverRevisions.set(target.id, response.revision);
          const savedAt = response.updatedAt || Date.now();
          RUNTIME.lastSavedAt = savedAt;
          target.updatedAt = savedAt;
          if (current === target) { current.updatedAt = savedAt; lastSaveError = ''; setSaveState('saved'); }
        } catch (error) {
          allOk = false;
          serverSaveQueued = false;
          lastSaveError = describeSaveError(error);
          if (current === target) setSaveState('error');
          toast(lastSaveError, 'error', 6200);
          break;
        }
        if (current !== target || (saveVersion <= sentVersion && !serverSaveQueued)) break;
      }
      return allOk;
    };
    serverSavePromise = loop().finally(() => {
      serverSavePromise = null;
      if (serverSaveQueued && RUNTIME.ready) {
        serverSaveQueued = false;
        scheduleSave();
      }
    });
    return serverSavePromise;
  }

  async function flushSave(options = {}) {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    return RUNTIME.ready ? flushServerSave(options) : false;
  }

  function scheduleSave() {
    saveVersion += 1;
    setSaveState('saving');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; flushSave(); }, 240);
  }

  function markChanged() {
    if (!current) return;
    current.updatedAt = Date.now();
    scheduleSave();
    refreshLive();
  }

  async function createBlankOnServer(name = '未命名角色') {
    const fresh = createBlank(name);
    const created = await apiRequest('/characters', { method: 'POST', body: { character: fresh } });
    const character = normalizeCharacter(created.character);
    serverRevisions.set(character.id, created.revision);
    return character;
  }

  async function bootstrapServer() {
    const data = await apiRequest('/characters?full=1');
    const nextStore = { version: 1, activeId: '', characters: [] };
    for (const entry of data.characters || []) {
      const character = normalizeCharacter(entry.character);
      serverRevisions.set(character.id, entry.revision);
      nextStore.characters.push(character);
    }
    if (!nextStore.characters.length) {
      const first = await createBlankOnServer('未命名角色');
      nextStore.characters.push(first);
    }
    let preferred = null;
    try { preferred = localStorage.getItem(SERVER_ACTIVE_KEY); } catch (error) { /* optional preference */ }
    current = nextStore.characters.find(c => c.id === preferred) || nextStore.characters[0];
    ui.boostSelectedAttrs = [];
    nextStore.activeId = current.id;
    store = nextStore;
    RUNTIME.lastSavedAt = Math.max(Date.now(), ...store.characters.map(c => Number(c.updatedAt) || 0));
    RUNTIME.ready = true;
  }

  function renderBootError(error) {
    const main = $('#main');
    const text = error && error.message ? error.message : '未知错误';
    main.innerHTML = `<section class="page"><div class="panel" style="max-width:640px;margin:70px auto;text-align:center;padding:42px 30px">
      <div class="empty-icon" style="margin:0 auto 16px">${icon('info')}</div>
      <p class="eyebrow" style="justify-content:center">BACKEND UNAVAILABLE</p>
      <h1 style="font-size:28px">暂时连接不上角色卡后端</h1>
      <p class="page-desc" style="margin:12px auto 8px">${esc(text)}</p>
      <p class="field-hint" style="margin:0 auto 22px">${esc(uiCopy('XC-09') || uiCopy('XC-10'))}</p>
      <button type="button" class="btn btn-primary" onclick="location.reload()">${icon('arrow')}重新连接后端</button>
    </div></section>`;
  }

  function renderBackendOnlyNotice() {
    const main = $('#main');
    main.innerHTML = `<section class="page"><div class="panel" style="max-width:640px;margin:70px auto;text-align:center;padding:42px 30px">
      <div class="empty-icon" style="margin:0 auto 16px">${icon('info')}</div>
      <p class="eyebrow" style="justify-content:center">BACKEND REQUIRED</p>
      <h1 style="font-size:28px">时隙卡册仅支持后端模式</h1>
      ${uiCopy('XC-07') ? `<p class="page-desc" style="margin:12px auto 8px">${esc(uiCopy('XC-07'))}</p>` : ''}
      ${uiCopy('XC-08') ? `<p class="field-hint" style="margin:0 auto 22px">${esc(uiCopy('XC-08'))}</p>` : ''}
      <a class="btn btn-primary" href="http://127.0.0.1:8787/">${icon('arrow')}前往本机后端</a>
    </div></section>`;
    const saveText = $('#saveText');
    if (saveText) saveText.textContent = '未连接后端';
    const chip = $('.baseline-chip');
    if (chip) chip.innerHTML = '仅支持 <strong>后端模式</strong> · 基准 1.3.0';
    const privacy = $('#privacyNote');
    if (privacy) privacy.textContent = uiCopy('XC-06');
  }

  function updateRuntimeChrome() {
    const privacy = $('#privacyNote');
    const chip = $('.baseline-chip');
    if (isNativeLocal()) {
      if (privacy) privacy.textContent = uiCopy('XC-05');
      if (chip) chip.innerHTML = '本机存储 <strong>可用</strong> · 基准 1.3.0';
    } else {
      if (privacy) privacy.textContent = uiCopy('XC-04');
      if (chip) chip.innerHTML = '后端 <strong>在线</strong> · 基准 1.3.0';
    }
  }

  // ------------------------------------------------------------------------
  // Derived values
  // ------------------------------------------------------------------------

  function computeCharacter(c) {
    const skillCosts = analyzeSkillCosts(c);
    const skillBonuses = SKILL_TOOLS.collectSkillBonuses ? SKILL_TOOLS.collectSkillBonuses(c, SKILL_PROFESSIONS) : null;
    const derived = FORMULA.deriveCharacter(c, { reference: REF, skillCosts, skillBonuses });
    // Live formula rows use the freshly computed result as their "last valid" fallback.
    FORMULA.syncFormulaValues(c, derived);
    return derived;
  }

  function hpTalentLabel(cls, kind) {
    if (!cls) return kind === 'hp' ? '体质天赋' : '意志天赋';
    const keys = kind === 'hp' ? cls.hpTalent : cls.spTalent;
    return keys.map(key => ATTR_LABEL[key] + '天赋').join(' + ');
  }

  function getOriginFeatures(originName) {
    const meta = ORIGIN_BY_NAME[originName];
    if (!meta || !meta.group) return [];
    return REF.originFeatures[meta.group] || [];
  }

  function getOriginReferenceSections(originName) {
    const meta = ORIGIN_BY_NAME[originName];
    if (!meta || !meta.identityGroup) return [];
    const sections = [
      {
        key: 'required',
        title: uiLabel('UI-TR-ORIGIN-REQUIRED', '必获特性'),
        badge: '必获',
        note: uiCopy('OR-01', 0),
        collapsible: false,
        features: REF.originFeatures['异变'] || [],
      },
      {
        key: 'identity',
        title: uiLabel('UI-TR-ORIGIN-IDENTITY', '身份特性 · ' + meta.name, { 名称: meta.name }),
        badge: '三选一',
        note: uiCopy('OR-01', 1),
        collapsible: false,
        features: REF.originFeatures[meta.identityGroup] || [],
      },
    ];
    const groups = Array.isArray(meta.extraFeatureGroups) ? meta.extraFeatureGroups : [];
    groups.forEach((groupName, index) => {
      sections.push({
        key: `extra-${index}`,
        title: uiLabel('UI-TR-ORIGIN-GROUP-TITLE', '故乡「' + groupName + '」特性参考', { 名称: groupName }),
        badge: '再选 1 项',
        note: index === 0 ? uiCopy('OR-01', 2) : '',
        collapsible: true,
        features: REF.originFeatures[groupName] || [],
      });
    });
    return sections;
  }

  function filterFeaturesByLevel(list, level) {
    const lvl = parseLevel(level);
    if (!lvl) return [];
    return list.filter(f => f.level !== null && f.level !== undefined && Number(f.level) <= lvl)
      .slice()
      .sort((a, b) => Number(a.level) - Number(b.level));
  }

  function getClassFeatures(c) {
    const clsName = c.profile.cls;
    if (!clsName || !CLASS_BY_NAME[clsName]) return [];
    const generic = REF.featureGroups['通用'] || [];
    const own = REF.featureGroups[clsName] || [];
    return filterFeaturesByLevel(generic.concat(own), c.profile.level);
  }

  function roleTier(role) {
    if (/二段/.test(role)) return 3;
    if (/一段/.test(role)) return 2;
    if (/分封/.test(role)) return 4;
    return 1;
  }

  function getRoleFeatures(role) {
    if (!role) return [];
    const base = String(role).replace(/（.*$/, '').trim();
    const tier = roleTier(role);
    const group = REF.featureGroups[base] || [];
    const chosen = [];
    if (group[0]) chosen.push(group[0]);
    if (tier >= 1 && tier < 4) {
      if (group[1]) chosen.push(group[1]);
      if (group[2]) chosen.push(group[2]);
    }
    if (tier > 1 && tier < 4 && group[3]) chosen.push(group[3]);
    if (tier > 2 && tier < 4 && group[4]) chosen.push(group[4]);
    return chosen;
  }

  function getSubclassFeatures(c) {
    const clsName = c.profile.cls;
    const sub = c.profile.subclass;
    if (!clsName || !sub) return [];
    if (clsName === '科技战士') {
      const match = String(sub).match(/^(.+?)（(.+)）$/);
      if (!match) return [];
      return filterFeaturesByLevel((REF.featureGroups[match[1]] || []).concat(REF.featureGroups[match[2]] || []), c.profile.level);
    }
    if (clsName === '超级使用者') return getRoleFeatures(sub);
    return filterFeaturesByLevel(REF.featureGroups[sub] || [], c.profile.level);
  }

  function getAutoFeatureGroups(c) {
    const result = [];
    const clsName = c.profile.cls;
    const cls = CLASS_BY_NAME[clsName] || null;
    const lvl = parseLevel(c.profile.level);
    if (cls) {
      result.push({
        key: 'class',
        kind: 'class',
        title: uiLabel('UI-TR-SEC-AUTO', '职业特性'),
        context: clsName + (lvl ? ' · Lv.' + lvl : ' · 尚未填写等级'),
        icon: 'traits',
        iconClass: '',
        features: getClassFeatures(c),
        emptyHint: lvl ? uiCopyLine('TR-04', 1) : uiCopyLine('TR-04', 2),
      });
    }
    if (cls && c.profile.subclass) {
      result.push({
        key: 'subclass',
        kind: 'subclass',
        title: uiLabel('UI-TR-SEC-SUB', '子职业特性'),
        context: c.profile.subclass + (lvl ? ' · Lv.' + lvl : ' · 尚未填写等级'),
        icon: 'skills',
        iconClass: 'sub',
        features: getSubclassFeatures(c),
        emptyHint: clsName === '科技战士' ? uiCopyLine('TR-04', 3) : uiCopyLine('TR-04', 4),
      });
    }
    if (c.profile.role1) {
      result.push({
        key: 'role1',
        kind: 'role',
        title: uiLabel('UI-TR-SEC-ROLE1', '额外战场职能 1'),
        context: c.profile.role1,
        icon: 'flag',
        iconClass: 'role',
        features: getRoleFeatures(c.profile.role1),
        emptyHint: uiCopyLine('TR-04', 5),
      });
    }
    if (c.profile.role2) {
      result.push({
        key: 'role2',
        kind: 'role',
        title: uiLabel('UI-TR-SEC-ROLE2', '额外战场职能 2'),
        context: c.profile.role2,
        icon: 'flag',
        iconClass: 'role',
        features: getRoleFeatures(c.profile.role2),
        emptyHint: uiCopyLine('TR-04', 5),
      });
    }
    return result;
  }

  function activeAutoFeatureCount(c) {
    return getAutoFeatureGroups(c).reduce((total, group) => total + group.features.length, 0);
  }

  // ------------------------------------------------------------------------
  // Live regions & top chrome
  // ------------------------------------------------------------------------

  let activeRoute = 'overview';

  function updateChrome() {
    const name = current.profile.name.trim() || '未命名角色';
    const cls = current.profile.cls;
    const lvl = parseLevel(current.profile.level);
    const sub = current.profile.subclass;
    const topName = $('#topName');
    const topMeta = $('#topMeta');
    const crumb = $('#crumbCurrent');
    if (topName) topName.textContent = name;
    if (topMeta) {
      if (!cls) topMeta.textContent = '尚未选择职业';
      else topMeta.textContent = [cls, lvl ? 'Lv.' + lvl : '', sub].filter(Boolean).join(' · ');
    }
    if (crumb) crumb.textContent = ROUTES[activeRoute] || uiLabel('UI-NAV-OVERVIEW', '概览');
    document.title = name + ' · ' + uiLabel('UI-BRAND-NAME', '时隙卡册');
    const heroName = $('#heroNameDisplay');
    if (heroName) heroName.textContent = name;
    const hasAvatar = Boolean(current.profile && current.profile.avatarImageId);
    const avatarNodes = [$('#topAvatar'), $('#topCharAvatar'), $('#sidebarCharAvatar'), $('#heroEmblem'), $('#profileAvatar')].filter(Boolean);
    avatarNodes.forEach(node => {
      node.innerHTML = renderAvatarContent(current, name);
      node.classList.toggle('has-avatar-img', hasAvatar);
      if (node.id === 'profileAvatar') {
        const images = currentAppearanceImages();
        const hint = hasAvatar ? '点击调整头像取景' : (images.length ? '点击选择立绘并裁剪头像' : '点击上传角色立绘');
        node.title = hint;
        node.setAttribute('aria-label', `${name} 头像：${hint}`);
      }
    });
    $$('[data-route-link]').forEach(link => {
      const isActive = link.dataset.routeLink === activeRoute;
      link.classList.toggle('active', isActive);
      if (isActive) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current');
    });
    const mobileMore = $('#mobileBottomMore');
    if (mobileMore) mobileMore.classList.toggle('active', !['overview', 'attributes', 'skills', 'inventory'].includes(activeRoute));
    updateCloudChrome();
  }

  function getEditorResource() {
    if (!ui.ledgerEditor) return null;
    return current.resources.find(r => r.id === ui.ledgerEditor) || null;
  }

  function getStatEditorInfo() {
    if (!ui.statEditor) return null;
    if (ui.statEditor.kind === 'currentIntelligence') {
      return { kind: 'currentIntelligence', key: 'currentIntelligence', vitalKey: 'intelligence', currentOnly: true, title: '智力', limitLabel: '智力上限', icon: 'skills' };
    }
    if (ui.statEditor.kind === 'extraHp' || ui.statEditor.kind === 'extraSp') {
      const isHp = ui.statEditor.kind === 'extraHp';
      return {
        kind: ui.statEditor.kind,
        key: ui.statEditor.kind,
        vitalKey: isHp ? 'hp' : 'sp',
        title: isHp ? '生命值' : '精神力',
        limitLabel: isHp ? '生命值上限' : '精神力上限',
        items: isHp ? current.extraHp : current.extraSp,
        path: isHp ? 'extraHp' : 'extraSp',
        icon: isHp ? 'heart' : 'spark',
      };
    }
    if (ui.statEditor.kind === 'extraQi') {
      return {
        kind: 'extraQi',
        key: 'extraQi',
        vitalKey: 'qi',
        title: '气',
        limitLabel: '气上限',
        items: current.extraQi,
        path: 'extraQi',
        icon: 'spark',
      };
    }
    if (ui.statEditor.kind === 'special') {
      const def = SPECIAL_BY_KEY[ui.statEditor.key];
      if (!def) return null;
      return { kind: 'special', key: def.key, title: def.label, items: current.special[def.key], path: 'special.' + def.key, icon: def.icon };
    }
    const index = Number(ui.statEditor.key);
    const attr = current.customAttrs[index];
    if (!attr) return null;
    return { kind: 'custom', key: index, title: attr.name || '自定义属性 ' + (index + 1), items: attr.items, path: 'customAttrs.' + index + '.items', icon: 'attributes' };
  }

  function statEditorTarget(info) {
    if (!info) return '';
    if (info.kind === 'extraHp') return 'hp.max';
    if (info.kind === 'extraSp') return 'sp.max';
    if (info.kind === 'extraQi') return 'qi.max';
    if (info.kind === 'special') return 'special.' + info.key;
    if (info.kind === 'custom') return 'custom.' + info.key;
    return '';
  }

  function liveValue(key, derived) {
    const parts = key.split('.');
    if (parts[0] === 'attr') {
      const [, attrKey, prop] = parts;
      const attr = derived.attrs[attrKey] || { talent: 0, extra: 0, total: 0 };
      if (prop === 'talent') return fmt(attr.talent);
      if (prop === 'extra') return fmt(attr.extra);
      if (prop === 'penalty') return fmt(attr.penalty || 0);
      if (prop === 'skillBonus') return fmt(attr.skillBonus || 0);
      if (prop === 'total') return fmt(attr.total);
      if (prop === 'extraMark') return attr.extra ? ' · 增减 ' + (attr.extra > 0 ? '+' : '') + fmt(attr.extra) : '';
      if (prop === 'bonusMark') return attr.skillBonus ? ' · 技能 ' + (attr.skillBonus > 0 ? '+' : '') + fmt(attr.skillBonus) : '';
      return '';
    }
    if (parts[0] === 'hp' || parts[0] === 'sp' || parts[0] === 'qi') {
      const vital = derived[parts[0]];
      const field = parts[1];
      if (!vital) return '';
      if (field === 'total') return fmt(vital.total);
      if (field === 'max') return fmt(vital.max ?? vital.total);
      if (field === 'current') return fmt(vital.current);
      if (field === 'base') return fmt(vital.base);
      if (field === 'talent') return fmt(vital.talentPer);
      if (field === 'talentContribution') return fmt(vital.talentContribution);
      if (field === 'extra') return fmt(vital.extra);
      if (field === 'attrBonus') return fmt(vital.attrBonus);
      if (field === 'skillBonus') return fmt(vital.skillBonus || 0);
      if (field === 'cost') return vital.cost > 0 ? '−' + fmt(vital.cost) : fmt(0);
      if (field === 'costAbs') return fmt(vital.cost);
      if (field === 'spent') return fmt(vital.spent || 0);
      return '';
    }
    if (parts[0] === 'intelligence') {
      const pool = derived.intelligence;
      const field = parts[1];
      if (field === 'current') return fmt(pool.current);
      if (field === 'max') return fmt(pool.max);
      if (field === 'spent') return fmt(pool.spent);
      return '';
    }
    if (parts[0] === 'special') return fmt(derived.specials[parts[1]] || 0);
    if (parts[0] === 'custom') return fmt(derived.customTotals[Number(parts[1])] || 0);
    if (parts[0] === 'resource') {
      const res = derived.resources[parts[1]] || { balance: 0, count: 0 };
      if (parts[2] === 'balance') return fmt(res.balance);
      if (parts[2] === 'count') return res.count ? res.count + ' 条流水' : '记一笔';
      return '';
    }
    if (key === 'editor.total') {
      if (ui.ledgerEditor) {
        const res = getEditorResource();
        return fmt(res ? sum(res.entries.map(entry => entry.amount)) : 0);
      }
      const info = getStatEditorInfo();
      return info ? fmt(sum(info.items.map(item => item.value)) + skillBonusTotalFor(statEditorTarget(info), derived)) : '0';
    }
    if (key === 'navSkills') return derived.counts.skills ? String(derived.counts.skills) : '';
    if (key === 'navLibrary') return officialLibrary.loaded && officialLibrary.items.length ? String(officialLibrary.items.length) : '';
    if (key === 'navItems') return officialItemLibrary.loaded && officialItemLibrary.items.length ? String(officialItemLibrary.items.length) : '';
    if (key === 'count.backpack') return derived.counts.backpack + ' 件';
    if (key === 'count.warehouse') return derived.counts.warehouse + ' 件';
    if (key === 'count.allies') return derived.counts.allies + ' 位';
    if (key === 'count.grudges') return derived.counts.grudges + ' 位';
    if (key === 'count.knowledge') return derived.counts.knowledge + ' 项';
    if (key === 'count.customTraits') return String(derived.counts.customTraits);
    return undefined;
  }

  function refreshLive() {
    if (!current) return;
    updateChrome();
    const derived = computeCharacter(current);
    $$('[data-live]').forEach(el => {
      const key = el.dataset.live;
      if (key === 'navSkills') {
        const count = derived.counts.skills;
        el.hidden = !count;
        el.textContent = count ? String(count) : '';
        return;
      }
      if (key === 'navLibrary') {
        const count = officialLibrary.loaded ? officialLibrary.items.length : 0;
        el.hidden = !count;
        el.textContent = count ? String(count) : '';
        return;
      }
      if (key === 'navItems') {
        const count = officialItemLibrary.loaded ? officialItemLibrary.items.length : 0;
        el.hidden = !count;
        el.textContent = count ? String(count) : '';
        return;
      }
      const value = liveValue(key, derived);
      if (value !== undefined) el.textContent = value;
      if ((el.classList.contains('resource-balance') || el.classList.contains('resource-pill-balance')) && key.startsWith('resource.')) {
        const liveRes = derived.resources[key.split('.')[1]];
        el.classList.toggle('negative', liveRes ? num(liveRes.balance) < 0 : false);
      }
    });
    $$('[data-overview-vital-step]').forEach(step => {
      const [kind, rawDelta] = (step.dataset.overviewVitalStep || '').split(':');
      const vital = derived[kind];
      const delta = Number(rawDelta);
      if (!vital || !Number.isFinite(delta) || (kind === 'qi' && !vital.enabled)) {
        step.disabled = true;
        return;
      }
      const ceiling = vital.total ?? vital.max ?? 0;
      step.disabled = delta < 0 ? vital.current <= 0 : vital.current >= ceiling;
    });
    const maxAttr = Math.max(1, ...ATTR_DEFS.map(def => derived.attrs[def.key].total));
    $$('[data-live-width]').forEach(el => {
      const attrKey = el.dataset.liveWidth;
      const total = derived.attrs[attrKey] ? derived.attrs[attrKey].total : 0;
      el.style.width = Math.min(100, Math.max(total > 0 ? 4 : 0, total / maxAttr * 100)) + '%';
    });
    const vitalForSync = ui.statEditor ? vitalKindOfEditor(ui.statEditor.kind) : null;
    const vitalInput = $('#vitalCurrentInput');
    if (vitalForSync === 'qi') {
      if (!vitalInput || (document.activeElement !== vitalInput && !vitalInput.classList.contains('is-invalid'))) syncVitalDialog('qi');
    } else if (vitalForSync && vitalInput && document.activeElement !== vitalInput && !vitalInput.classList.contains('is-invalid')) {
      syncVitalDialog(vitalForSync);
    }
    refreshFormulaFeedback(derived);
  }

  // ------------------------------------------------------------------------
  // Shared render helpers
  // ------------------------------------------------------------------------

  function pageHead(eyebrow, title, descKey, actions = '') {
    return `<header class="page-head">
      <div class="page-head-copy"><p class="eyebrow">${esc(eyebrow)}</p><div class="page-title-line"><h1>${esc(title)}</h1>${descKey ? helpDetails(descKey, { className: 'ui-help-page', title: '查看本页说明' }) : ''}</div></div>
      ${actions ? `<div class="page-actions">${actions}</div>` : ''}
    </header>`;
  }

  function selectOptions(list, selected, placeholder, disabled = false) {
    const has = list.includes(selected);
    return `<option value=""${(!selected || !has) ? ' selected' : ''}>${esc(placeholder)}</option>` +
      list.map(item => `<option value="${esc(item)}"${item === selected ? ' selected' : ''}>${esc(item)}</option>`).join('') +
      (!has && selected ? `<option value="${esc(selected)}" selected>${esc(selected)}（当前值）</option>` : '');
  }

  function autoGrow(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    el.style.height = 'auto';
    const min = parseFloat(window.getComputedStyle(el).minHeight) || 0;
    el.style.height = Math.max(min, el.scrollHeight + 2) + 'px';
  }

  function autoGrowAll(root = document) {
    $$('textarea', root).forEach(autoGrow);
  }

  function focusSoon(selectorOrBind, useBind = false) {
    requestAnimationFrame(() => {
      const el = useBind ? $(`[data-bind="${selectorOrBind}"]`) : $(selectorOrBind);
      if (!el) return;
      el.focus({ preventScroll: false });
      if (el.tagName === 'INPUT' && ['text', 'number'].includes(el.type)) {
        try { el.select(); } catch (error) { /* select is a convenience */ }
      }
    });
  }

  // ------------------------------------------------------------------------
  // Overview
  // ------------------------------------------------------------------------

  function renderOverview() {
    const c = current;
    const d = computeCharacter(c);
    const name = c.profile.name.trim() || '未命名角色';
    const lvl = parseLevel(c.profile.level);
    const cls = c.profile.cls;
    const sub = c.profile.subclass;
    const origin = c.profile.origin;
    const unifiedSkills = getUnifiedSpellRows(c);
    const skillCount = unifiedSkills.length;
    const favoriteCount = unifiedSkills.filter(row => row.favorite).length;
    const autoGroups = getAutoFeatureGroups(c);
    const autoCount = autoGroups.reduce((total, g) => total + g.features.length, 0);
    const journalEntries = c.journal.filter(j => j.event.trim() || j.gain.trim());
    const recentJournal = journalEntries.slice(-3).reverse();
    const maxAttr = Math.max(1, ...ATTR_DEFS.map(def => d.attrs[def.key].total));

    const tags = [];
    if (origin) tags.push(`<span class="hero-tag">${icon('flag')}${esc(origin)}</span>`);
    if (cls) tags.push(`<span class="hero-tag primary">${icon('traits')}${esc(cls)}</span>`);
    if (sub) tags.push(`<span class="hero-tag">${icon('spark')}${esc(sub)}</span>`);
    if (c.profile.race) tags.push(`<span class="hero-tag">${icon('relations')}${esc(c.profile.race)}</span>`);
    if (c.profile.role1) tags.push(`<span class="hero-tag">${icon('target')}${esc(c.profile.role1)}</span>`);
    if (c.profile.role2) tags.push(`<span class="hero-tag">${icon('target')}${esc(c.profile.role2)}</span>`);

    const attrRows = ATTR_DEFS.map(def => {
      const a = d.attrs[def.key];
      const pct = Math.min(100, Math.max(a.total > 0 ? 4 : 0, a.total / maxAttr * 100));
      const isPool = def.key === 'intelligence' && d.intelligence.enabled;
      const transcendent = Boolean(a.transcendent);
      const valueHtml = isPool
        ? `<span class="overview-attr-value is-pool" title="当前智力 / 智力上限，点击查看属性明细"><span data-live="intelligence.current">${fmt(d.intelligence.current)}</span><span class="attr-pool-slash">/</span><span data-live="intelligence.max">${fmt(d.intelligence.max)}</span></span>`
        : `<span class="overview-attr-value" data-live="attr.${def.key}.total">${fmt(a.total)}</span>`;
      return `<button type="button" class="overview-attr ${isPool ? 'is-pool' : ''} ${transcendent ? 'is-transcendent' : ''}" data-action="go-attr" data-key="${def.key}" aria-label="查看${def.label}属性明细${transcendent ? '，超凡属性，检定使用 D100' : ''}${isPool ? `，当前 ${fmt(d.intelligence.current)} / 上限 ${fmt(d.intelligence.max)}` : ''}">
        <span class="overview-attr-name">${def.label}${transcendent ? `<span class="transcendent-badge compact" title="${esc(uiCopy('GR-03'))}">超凡 D100</span>` : ''}</span>
        <span class="overview-attr-track" aria-hidden="true"><span class="overview-attr-fill" data-live-width="${def.key}" style="width:${pct}%"></span></span>
        <span class="overview-attr-talent" data-live="attr.${def.key}.talent">${fmt(a.talent)}</span>
        ${valueHtml}
      </button>`;
    }).join('');

    let glanceBody;
    if (skillCount) {
      const ordered = unifiedSkills.slice().sort((a, b) => Number(b.active) - Number(a.active) || Number(b.favorite) - Number(a.favorite) || a.order - b.order).slice(0, 5).map(row => ({ s: { ...row.skill, id: row.id }, row }));
      glanceBody = `<form class="glance-search" id="glanceSearchForm" role="search">
          ${icon('search')}
          <input id="glanceSkillSearch" type="search" autocomplete="off" placeholder="${esc(uiCopy('OV-02'))}" aria-label="到技能列表中搜索">
          <button type="submit" aria-label="搜索技能">${icon('arrow')}</button>
        </form>
        <div class="glance-list">${ordered.map(({ s, row }) => {
          const def = getSkillProfession(s.professionCode);
          const tags = Array.isArray(row.tags) ? row.tags : skillTags(s);
          const notes = String(s.notes || '').trim();
          let readonlyEntry;
          let previewText;
          let badge = '';
          if (row.owner) {
            const fields = readonlySkillFieldPairs(row.skill.fields, null);
            const effects = grantEffectsForSkill(row.skill, row.owner, c).map(effect => ({
              label: MARKER_ENHANCEMENT_LABELS[effect.kind] || '给魔法的效果',
              ownerName: String(effect.ownerName || '').trim(),
              effect: String(effect.effect || '').trim(),
            }));
            badge = readonlyGrantedOwnerLabel({ ownerKind: row.owner.kind, ownerName: row.owner.ownerName });
            previewText = readonlyGrantPreview(fields, notes);
            readonlyEntry = {
              grant: true,
              name: String(s.name || '').trim() || '未命名法术',
              professionLabel: '',
              sourceLabel: badge,
              status: readonlyGrantedStatus({ ownerActive: row.owner.ownerActive, skill: row.skill }),
              tags,
              fields,
              notes,
              effects,
            };
          } else {
            const fields = readonlySkillFieldPairs(s.fields, def);
            const firstField = fields.find(pair => pair.key !== '特征');
            badge = def ? def.skillType : '';
            previewText = skillPreviewText(s) || notes || (firstField && firstField.value) || '';
            readonlyEntry = {
              grant: false,
              name: String(s.name || '').trim() || '未命名技能',
              professionLabel: def ? [def.name, def.skillType].filter(Boolean).join(' · ') : '',
              sourceLabel: '',
              status: s.equipped === false ? '未装配' : '',
              tags,
              fields,
              notes,
              effects: [],
            };
          }
          const preview = (previewText || '尚未填写效果').replace(/\s+/g, ' ');
          const name = String(s.name || '').trim() || (row.owner ? '未命名法术' : '未命名技能');
          return `<details class="glance-skill-card">
            <summary class="glance-skill-summary">
              ${s.favorite ? `<span class="mini-star">${icon('star')}</span>` : ''}
              <span class="glance-skill-copy"><strong><span>${esc(name)}</span>${badge ? `<em class="glance-skill-type${row.owner ? ' is-source' : ''}">${esc(badge)}</em>` : ''}</strong><small>${esc(preview)}</small></span>
              <span class="glance-skill-fold" aria-hidden="true">${icon('chevron')}</span>
            </summary>
            <div class="glance-skill-body">${readonlySkillBodyHtml(readonlyEntry)}<button type="button" class="btn-link glance-skill-edit" data-action="open-skill" data-id="${esc(s.id)}">在技能页编辑 →</button></div>
          </details>`;
        }).join('')}</div>
        <div class="glance-more"><span>共 ${skillCount} 项技能 · ${favoriteCount} 项收藏</span><button type="button" class="btn-link" data-action="go-skills">进入技能列表 →</button></div>`;
    } else {
      glanceBody = `<div class="empty-state compact">
        <div class="empty-icon">${icon('skills')}</div><h3>${esc(uiLabel('UI-OV-SKILL-NONE-TITLE', '把常用技能放进卡册'))}</h3>
        <p>${esc(uiCopy('OV-03'))}</p>
        <button type="button" class="btn btn-primary btn-sm" data-action="add-skill">${icon('plus')}${esc(uiLabel('UI-OV-ADD-FIRST-SKILL', '添加第一项技能'))}</button>
      </div>`;
    }

    const knowledge = c.knowledge.filter(k => k.name.trim() || String(k.level).trim() || k.proficiency);
    const knowledgeBody = knowledge.length
      ? `<table class="mini-table"><thead><tr><th>知识</th><th>等级</th><th>熟练度</th></tr></thead><tbody>${knowledge.slice(0, 6).map(k => `<tr><td title="${esc(k.name)}">${esc(k.name || '未命名知识')}</td><td>${esc(knowledgeLevelText(k.level))}</td><td class="num">${k.proficiency ? fmt(k.proficiency) : '—'}</td></tr>`).join('')}</tbody></table>
         ${knowledge.length > 6 ? `<div class="glance-more"><span>还有 ${knowledge.length - 6} 项知识</span><button type="button" class="btn-link" data-action="go-knowledge">查看全部 →</button></div>` : ''}`
      : `<div class="empty-state compact"><div class="empty-icon">${icon('scroll')}</div><h3>${esc(uiLabel('UI-OV-KNOWLEDGE-TITLE', '记下你会的知识'))}</h3><p>${esc(uiCopy('OV-04'))}</p><button type="button" class="btn btn-soft btn-sm" data-action="go-knowledge">${icon('plus')}${esc(uiLabel('UI-OV-GO-KNOWLEDGE', '去添加知识'))}</button></div>`;

    const chronicleBody = recentJournal.length
      ? `<div class="chronicle-mini">${recentJournal.map(j => `<div class="chronicle-line"><span class="chronicle-dot" aria-hidden="true"></span><div class="chronicle-copy"><h4>${esc(j.event.trim() || '一次难忘的经历')}</h4>${j.gain.trim() ? `<p>${esc(j.gain)}</p>` : ''}</div></div>`).join('')}</div>
         <div class="glance-more"><span>${esc(uiCopy('OV-05'))}</span><button type="button" class="btn-link" data-action="go-profile">${esc(uiLabel('UI-OV-CONTINUE-WRITE', '继续书写 →'))}</button></div>`
      : `<div class="empty-state compact"><div class="empty-icon">${icon('edit')}</div><h3>${esc(uiLabel('UI-OV-JOURNAL-TITLE', '冒险，从第一行记录开始'))}</h3><p>${esc(uiCopy('OV-06'))}</p><button type="button" class="btn btn-soft btn-sm" data-action="go-profile">${icon('plus')}${esc(uiLabel('UI-OV-ADD-ENTRY', '写一条冒险记录'))}</button></div>`;

    const subtitle = tags.length ? tags.join('') : `<span class="no-tags">${esc(uiCopy('OV-07'))}</span>`;

    return `<section class="page page-overview">
      <div class="hero-card">
        <div class="hero-copy">
          <p class="hero-eyebrow">${esc(uiLabel('UI-OV-HERO-KICKER', 'ADVENTURER DOSSIER · 角色档案'))}</p>
          <div class="hero-name-line"><h1 class="hero-name" id="heroNameDisplay">${esc(name)}</h1><span class="hero-level"><small>${esc(uiLabel('UI-OV-LEVEL', '等级'))}</small>${lvl ? 'LV ' + esc(lvl) : esc(uiLabel('UI-OV-UNRATED', '未定级'))}</span></div>
          <div class="hero-tags">${subtitle}</div>
          <div class="hero-actions">
            <button type="button" class="btn btn-lime" data-action="go-profile">${icon('edit')}${esc(uiLabel('UI-OV-EDIT-PROFILE', '编辑基础档案'))}</button>
            <button type="button" class="btn btn-ghost" data-action="go-skills">${icon('search')}${esc(uiLabel('UI-OV-SKILL-SEARCH', '技能速查'))}</button>
            <button type="button" class="btn btn-ghost" data-action="go-attributes">${icon('attributes')}${esc(uiLabel('UI-OV-ATTR-GROWTH', '属性与提升'))}</button>
            <button type="button" class="btn btn-ghost" data-action="cloud-open-share">${icon('share')}${esc(uiLabel('UI-CLOUD-SHARE-BUTTON', '分享到云端'))}</button>
            <button type="button" class="btn btn-ghost" data-action="cloud-open-import">${icon('download')}${esc(uiLabel('UI-CLOUD-IMPORT-BUTTON', '分享码导入'))}</button>
          </div>
        </div>
        <div class="hero-crest" aria-hidden="true">
          <svg class="hero-orbit-svg" viewBox="0 0 200 200"><circle class="orbit-ring" cx="100" cy="100" r="77"/><ellipse class="orbit-dash" cx="100" cy="100" rx="96" ry="36" transform="rotate(-30 100 100)"/><circle class="orbit-dot" cx="173" cy="64" r="3"/><circle class="orbit-dot" cx="36" cy="38" r="2"/><circle class="orbit-dot" cx="169" cy="145" r="1.6"/></svg>
          <div class="hero-emblem ${c.profile && c.profile.avatarImageId ? 'has-avatar-img' : ''}" id="heroEmblem" title="${c.profile && c.profile.avatarImageId ? '当前角色头像' : ''}">${renderAvatarContent(c, name)}</div>
          <span class="hero-seal">S·T 1.3.0</span>
        </div>
      </div>

      <div class="stat-grid ${d.intelligence.enabled ? 'has-intelligence' : ''} ${d.qi && d.qi.enabled ? 'has-qi' : ''}">
        <div class="stat-card hp is-interactive">
          <button type="button" class="stat-card-main" data-action="open-stat" data-kind="extraHp" aria-haspopup="dialog" aria-label="生命值：当前 ${fmt(d.hp.current)} / 上限 ${fmt(d.hp.total)}，点击调整" title="点击调整生命值与上限来源">
            <span class="stat-icon">${icon('heart')}</span>
            <div class="stat-copy"><span class="stat-label">生命值</span><span class="stat-number"><span data-live="hp.current">${fmt(d.hp.current)}</span><span class="vital-slash">/</span><span data-live="hp.total">${fmt(d.hp.total)}</span></span><span class="stat-foot">当前 / 上限 · 基础 <span data-live="hp.base">${fmt(d.hp.base)}</span> · 额外 <span data-live="hp.extra">${fmt(d.hp.extra)}</span>${d.hp.cost > 0 ? ` · 代价 −<span data-live="hp.costAbs">${fmt(d.hp.cost)}</span>` : ''}</span></div>
          </button>
          <div class="stat-quick-steps" aria-label="生命值快捷调整">
            <button type="button" class="stat-quick-step" data-action="adjust-vital-current" data-kind="hp" data-delta="-1" data-overview-vital-step="hp:-1" aria-label="生命值减少 1 点" title="生命值 −1" ${d.hp.current <= 0 ? 'disabled' : ''}>−</button>
            <button type="button" class="stat-quick-step" data-action="adjust-vital-current" data-kind="hp" data-delta="1" data-overview-vital-step="hp:1" aria-label="生命值恢复 1 点" title="生命值 +1" ${d.hp.current >= d.hp.total ? 'disabled' : ''}>＋</button>
          </div>
        </div>
        <div class="stat-card sp is-interactive">
          <button type="button" class="stat-card-main" data-action="open-stat" data-kind="extraSp" aria-haspopup="dialog" aria-label="精神力：当前 ${fmt(d.sp.current)} / 上限 ${fmt(d.sp.total)}，点击调整" title="点击调整精神力与上限来源">
            <span class="stat-icon">${icon('spark')}</span>
            <div class="stat-copy"><span class="stat-label">精神力</span><span class="stat-number"><span data-live="sp.current">${fmt(d.sp.current)}</span><span class="vital-slash">/</span><span data-live="sp.total">${fmt(d.sp.total)}</span></span><span class="stat-foot">当前 / 上限 · 基础 <span data-live="sp.base">${fmt(d.sp.base)}</span> · 额外 <span data-live="sp.extra">${fmt(d.sp.extra)}</span>${d.sp.cost > 0 ? ` · 代价 −<span data-live="sp.costAbs">${fmt(d.sp.cost)}</span>` : ''}</span></div>
          </button>
          <div class="stat-quick-steps" aria-label="精神力快捷调整">
            <button type="button" class="stat-quick-step" data-action="adjust-vital-current" data-kind="sp" data-delta="-1" data-overview-vital-step="sp:-1" aria-label="精神力减少 1 点" title="精神力 −1" ${d.sp.current <= 0 ? 'disabled' : ''}>−</button>
            <button type="button" class="stat-quick-step" data-action="adjust-vital-current" data-kind="sp" data-delta="1" data-overview-vital-step="sp:1" aria-label="精神力恢复 1 点" title="精神力 +1" ${d.sp.current >= d.sp.total ? 'disabled' : ''}>＋</button>
          </div>
        </div>
        ${d.intelligence.enabled ? `<button type="button" class="stat-card intelligence" data-action="open-stat" data-kind="currentIntelligence" title="${esc(uiCopy('OV-08'))}" aria-label="智力：当前 ${fmt(d.intelligence.current)} / 上限 ${fmt(d.intelligence.max)}，点击调整"><span class="stat-icon">${icon('skills')}</span><div class="stat-copy"><span class="stat-label">智力 · 文明施法</span><span class="stat-number"><span data-live="intelligence.current">${fmt(d.intelligence.current)}</span><span class="vital-slash">/</span><span data-live="intelligence.max">${fmt(d.intelligence.max)}</span></span><span class="stat-foot">${esc(uiCopy('OV-09', 0, { 已消耗点数: fmt(d.intelligence.spent) }))}</span></div></button>` : ''}
        ${d.qi && d.qi.enabled ? `<div class="stat-card qi is-interactive">
          <button type="button" class="stat-card-main" data-action="open-stat" data-kind="extraQi" aria-haspopup="dialog" title="${esc(uiCopy('QI-01'))}" aria-label="气 · 实劲：当前 ${fmt(d.qi.current)} / 上限 ${fmt(d.qi.max)}，点击调整">
            <span class="stat-icon">${icon('spark')}</span>
            <div class="stat-copy"><span class="stat-label">${esc(uiLabel('UI-ATTR-QI-LABEL', '气 · 实劲'))}</span><span class="stat-number"><span data-live="qi.current">${fmt(d.qi.current)}</span><span class="vital-slash">/</span><span data-live="qi.max">${fmt(d.qi.max)}</span></span><span class="stat-foot">当前 / 上限 · 基础 <span data-live="qi.base">${fmt(d.qi.base)}</span> · 额外 <span data-live="qi.extra">${fmt(d.qi.extra)}</span> · 已消耗 <span data-live="qi.spent">${fmt(d.qi.spent)}</span></span></div>
          </button>
          <div class="stat-quick-steps" aria-label="气快捷调整">
            <button type="button" class="stat-quick-step" data-action="adjust-vital-current" data-kind="qi" data-delta="-1" data-overview-vital-step="qi:-1" aria-label="气减少 1 点" title="气 −1" ${d.qi.current <= 0 ? 'disabled' : ''}>−</button>
            <button type="button" class="stat-quick-step" data-action="adjust-vital-current" data-kind="qi" data-delta="1" data-overview-vital-step="qi:1" aria-label="气恢复 1 点" title="气 +1" ${d.qi.current >= d.qi.max ? 'disabled' : ''}>＋</button>
          </div>
        </div>` : ''}
        <div class="stat-card armor is-interactive">
          <button type="button" class="stat-card-main" data-action="open-stat" data-kind="special" data-key="armor" aria-haspopup="dialog" aria-label="护甲：${fmt(d.specials.armor)}，点击调整来源" title="点击调整护甲来源">
            <span class="stat-icon">${icon('shield')}</span>
            <div class="stat-copy"><span class="stat-label">护甲</span><span class="stat-number"><span data-live="special.armor">${fmt(d.specials.armor)}</span></span><span class="stat-foot">${esc(uiCopy('OV-10'))}</span></div>
          </button>
        </div>
        <div class="stat-card hit is-interactive">
          <button type="button" class="stat-card-main" data-action="open-stat" data-kind="special" data-key="hit" aria-haspopup="dialog" aria-label="命中：${fmt(d.specials.hit)}，点击调整来源" title="点击调整命中来源">
            <span class="stat-icon">${icon('target')}</span>
            <div class="stat-copy"><span class="stat-label">命中</span><span class="stat-number"><span data-live="special.hit">${fmt(d.specials.hit)}</span></span><span class="stat-foot">${esc(uiCopy('OV-11'))}</span></div>
          </button>
        </div>
      </div>

      <div class="dashboard-grid">
        <section class="panel span-7">
          <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('attributes')}</span>${esc(uiLabel('UI-OV-PANEL-ATTRS', '基础属性'))}</h2><button class="btn-link" type="button" data-action="go-attributes">${esc(uiLabel('UI-OV-MANAGE-ATTRS', '管理属性成长 →'))}</button></div>
          <div class="overview-attrs">${attrRows}</div>
          <div class="attr-legend"><span><i class="legend-dot"></i>${esc(uiCopy('OV-12', 0))}</span>${uiCopy('OV-12', 1) ? `<span><i class="legend-bar"></i>${esc(uiCopy('OV-12', 1))}</span>` : ''}</div>
        </section>

        <section class="panel span-5">
          <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('skills')}</span>${esc(uiLabel('UI-OV-SKILL-SEARCH', '技能速查'))}</h2><span class="chip chip-teal">${skillCount} 项</span></div>
          ${glanceBody}
        </section>

        <section class="panel span-7">
          <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('edit')}</span>${esc(uiLabel('UI-OV-PANEL-JOURNAL', '最近经历'))}</h2><button class="btn-link" type="button" data-action="go-profile">${esc(uiLabel('UI-OV-CONTINUE-WRITE', '继续书写 →'))}</button></div>
          ${chronicleBody}
        </section>

        <section class="panel span-5">
          <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('scroll')}</span>${esc(uiLabel('UI-OV-PANEL-KNOWLEDGE', '知识速览'))}</h2><span class="chip">${knowledge.length} 项</span></div>
          ${knowledgeBody}
        </section>

        <section class="panel span-12">
          <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('traits')}</span>${esc(uiLabel('UI-OV-PANEL-TRAITS', '能力掠影'))}</h2><button class="btn-link" type="button" data-action="go-traits">${esc(uiLabel('UI-OV-VIEW-TRAITS', '查看全部特性 →'))}</button></div>
          <div class="chips-row">
            <span class="chip chip-teal">${icon('traits')} 已解锁自动特性 <b>${autoCount}</b> 项</span>
            <span class="chip chip-gold">${icon('bookmark')} 已收录自选特性 <b>${d.counts.customTraits}</b> 项</span>
            <span class="chip">${cls ? esc(cls + (sub ? ' · ' + sub : '')) : '尚未选择职业与子职业'}</span>
            <a class="btn-link" href="#traits" style="margin-left:auto">${esc(uiLabel('UI-OV-TRAITS-LINK', '去整理特性、备注与故乡参考 →'))}</a>
          </div>
        </section>
      </div>
    </section>`;
  }

  function renderGlanceSearchSubmit() {
    const input = $('#glanceSkillSearch');
    if (!input) return;
    ui.skillQuery = input.value.trim();
    ui.skillFilter = 'all';
    ui.selectedSkillId = null;
    go('skills');
  }

  // ------------------------------------------------------------------------
  // Profile
  // ------------------------------------------------------------------------

  function renderProfile() {
    const c = current;
    const p = c.profile;
    const originNames = REF.origins.map(o => o.name);
    const classNames = REF.classes.map(cls => cls.name);
    const subclasses = p.cls && REF.subclasses[p.cls] ? REF.subclasses[p.cls] : [];
    const clsMeta = CLASS_BY_NAME[p.cls] || null;
    const name = p.name.trim() || '未命名角色';
    const images = currentAppearanceImages();
    const hasAvatar = Boolean(p.avatarImageId && images.some(img => img && img.id === p.avatarImageId));
    const avatarHandleHint = hasAvatar ? '点击调整头像取景' : (images.length ? '点击选择立绘并裁剪头像' : '点击上传角色立绘');
    const profileTab = ['appearance', 'background', 'journal'].includes(ui.profileMobileTab) ? ui.profileMobileTab : 'appearance';

    const journalRows = c.journal.map((entry, index) => `<div class="journal-entry" data-index="${index}">
      <div class="journal-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</div>
      <div class="field journal-field"><label class="field-label" for="journalEvent${index}">经历</label><textarea id="journalEvent${index}" class="textarea" data-bind="journal.${index}.event" placeholder="发生了什么？遇见了谁？">${esc(entry.event)}</textarea></div>
      <div class="field journal-field"><label class="field-label" for="journalGain${index}">收获</label><textarea id="journalGain${index}" class="textarea" data-bind="journal.${index}.gain" placeholder="获得了什么？学到或失去了什么？">${esc(entry.gain)}</textarea></div>
      <button type="button" class="icon-btn" data-action="remove-journal" data-id="${esc(entry.id)}" aria-label="移除此条冒险记录" title="移除此条记录">${icon('trash')}</button>
    </div>`).join('');

    const galleryCards = images.map((img, index) => {
      const isAvatar = p.avatarImageId === img.id;
      const label = String(img.label || '').trim() || '未命名立绘';
      const metaParts = [];
      if (img.width && img.height) metaParts.push(`${img.width}×${img.height}`);
      if (img.sizeBytes) metaParts.push(formatFileSize(img.sizeBytes));
      return `<div class="appearance-card ${isAvatar ? 'is-avatar' : ''}" data-image-id="${esc(img.id)}">
        <button type="button" class="appearance-thumb" data-action="open-image-lightbox" data-image-id="${esc(img.id)}" title="点击查看大图" aria-label="放大查看「${esc(label)}」">
          <img ${imgSrcAttrs(characterImageUrl(c.id, img.id), ` alt="${esc(label)}" loading="lazy" draggable="false"`)}>
          ${isAvatar ? `<span class="avatar-star-badge">${icon('star')}当前头像</span>` : ''}
        </button>
        <div class="appearance-card-body">
          <input class="input appearance-label-input" type="text" data-bind="profile.appearanceImages.${index}.label" value="${esc(img.label || '')}" maxlength="60" placeholder="标签：常服 / 泳装 / 战斗形态" aria-label="第 ${index + 1} 张立绘的标签">
          <div class="appearance-meta">${esc(metaParts.join(' · '))}</div>
          <div class="appearance-card-actions">
            <button type="button" class="btn btn-soft btn-sm appearance-crop-btn" data-action="open-avatar-crop" data-image-id="${esc(img.id)}">${icon('target')}${isAvatar ? uiLabel('UI-PR-ADJUST-CROP', '调取景') : uiLabel('UI-PR-SET-AVATAR', '设为头像')}</button>
            <button type="button" class="btn btn-ghost btn-sm appearance-delete-btn" data-action="delete-appearance-image" data-image-id="${esc(img.id)}" aria-label="删除「${esc(label)}」">${icon('trash')}${esc(uiLabel('UI-BTN-DELETE', '删除'))}</button>
          </div>
        </div>
      </div>`;
    }).join('');
    const appearanceGalleryHtml = `<div class="appearance-gallery-box">
      <div class="appearance-gallery-head">
        <div class="appearance-gallery-heading">
          <p class="panel-kicker">${esc(uiLabel('UI-PR-GALLERY-KICKER', 'APPEARANCE GALLERY · 角色外貌图片 / 立绘'))}</p>
          <h3 class="appearance-gallery-title"><span class="title-icon">${icon('profile')}</span>${esc(uiLabel('UI-PR-GALLERY-TITLE', '外貌图片（' + images.length + ' 张）', { 数量: images.length }))}</h3>
        </div>
        <div class="appearance-gallery-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="trigger-image-upload">${icon('upload')}${esc(uiLabel('UI-PR-UPLOAD', '上传图片'))}</button>
          ${p.avatarImageId ? `<button type="button" class="btn btn-ghost btn-sm" data-action="clear-character-avatar">${icon('close')}${esc(uiLabel('UI-PR-CLEAR-AVATAR', '清除头像'))}</button>` : ''}
        </div>
      </div>
      <p class="field-hint appearance-gallery-hint">${esc(uiCopy('IMG-01'))}</p>
      ${images.length ? `<div class="appearance-gallery">${galleryCards}</div>` : `<div class="appearance-empty"><span class="appearance-empty-icon">${icon('upload')}</span><p>${esc(uiLabel('UI-PR-GALLERY-EMPTY', '还没有立绘。点击「上传图片」添加角色外貌图，上传后即可设为头像并裁剪取景。'))}</p></div>`}
    </div>`;

    const linkage = clsMeta
      ? `<div class="callout teal"><span>${icon('info')}</span><p><strong>已识别 ${esc(p.cls)}${p.subclass ? ' · ' + esc(p.subclass) : ''}：</strong>${p.subclass ? esc(uiCopy('PR-02')) : esc(uiCopy('PR-03'))}${!parseLevel(p.level) ? ' ' + esc(uiCopy('PR-04')) : ''}</p></div>`
      : `<div class="callout"><span>${icon('info')}</span><p>${esc(uiCopy('PR-05'))}</p></div>`;

    return `<section class="page page-profile">
      ${pageHead(uiLabel('UI-PR-EYEBROW', 'DOSSIER · 人物档案'), uiLabel('UI-PR-TITLE', '基础档案'), 'PR-01')}
      <section class="panel">
        <div class="profile-top">
          <div class="profile-badge">
            <button type="button" class="big-avatar profile-avatar-btn ${hasAvatar ? 'has-avatar-img' : ''}" id="profileAvatar" data-action="profile-avatar-click" title="${avatarHandleHint}" aria-label="${esc(name)} 头像：${avatarHandleHint}">${renderAvatarContent(c, name)}</button>
            <div class="profile-badge-meta"><small>ADVENTURER</small><span class="seal">${p.cls ? esc(p.cls) : '未定职业'}</span></div>
          </div>
          <div class="form-grid">
            <div class="field col-6 pf-name"><label for="profileName">角色姓名</label><input id="profileName" class="input input-name" type="text" data-bind="profile.name" value="${esc(p.name)}" placeholder="你的冒险者叫什么？" autocomplete="off" maxlength="40"></div>
            <div class="field col-3 pf-half"><label for="profilePlayer">玩家</label><input id="profilePlayer" class="input" type="text" data-bind="profile.player" value="${esc(p.player)}" placeholder="PL 的名字" autocomplete="off"></div>
            <div class="field col-3 pf-half"><label for="profileGender">性别</label><input id="profileGender" class="input" type="text" data-bind="profile.gender" value="${esc(p.gender)}" placeholder="选填" autocomplete="off"></div>
            <div class="field col-3 pf-half"><label for="profileRace">种族</label><input id="profileRace" class="input" type="text" data-bind="profile.race" value="${esc(p.race)}" placeholder="人类、精灵……" autocomplete="off"></div>
            <div class="field col-3 pf-half"><label for="profileAge">年龄</label><input id="profileAge" class="input" type="text" data-bind="profile.age" value="${esc(p.age)}" placeholder="选填" autocomplete="off"></div>
            <div class="field col-2 pf-half"><label for="profileLevel">等级</label><input id="profileLevel" class="input input-number" type="number" min="0" step="1" inputmode="numeric" data-bind="profile.level" data-num="true" data-int="true" data-nullable="true" value="${p.level === null || p.level === undefined ? '' : esc(p.level)}" placeholder="—"></div>
            <div class="field col-4 pf-full"><label for="profileOrigin">故乡</label><select id="profileOrigin" class="select" data-bind="profile.origin" data-rerender="true">${selectOptions(originNames, p.origin, '选择故乡')}</select></div>
            <div class="field col-4 pf-full"><label for="profileClass">职业</label><select id="profileClass" class="select" data-bind="profile.cls" data-rerender="true">${selectOptions(classNames, p.cls, '选择战职')}</select></div>
            <div class="field col-4 pf-full"><label for="profileSubclass">子职业</label><select id="profileSubclass" class="select" data-bind="profile.subclass" data-rerender="true" ${!p.cls ? 'disabled' : ''}>${selectOptions(subclasses, p.subclass, p.cls ? (subclasses.length ? '选择子职业' : '此职业暂无子职业') : '请先选择职业')}</select></div>
            <div class="field col-4 pf-half"><label for="profileRole1">额外战场职能 1</label><select id="profileRole1" class="select" data-bind="profile.role1" data-rerender="true">${selectOptions(REF.roles, p.role1, '未选择')}</select></div>
            <div class="field col-4 pf-half"><label for="profileRole2">额外战场职能 2</label><select id="profileRole2" class="select" data-bind="profile.role2" data-rerender="true">${selectOptions(REF.roles, p.role2, '未选择')}</select></div>
            <div class="field col-4 pf-half"><span class="field-label">职业核心</span><div class="input" style="background:#f6f2e7;color:var(--ink-soft)">${clsMeta ? esc(clsMeta.coreName) : '选择职业后显示'}</div></div>
          </div>
        </div>
        <div class="section-gap">${linkage}</div>
      </section>

      <div class="profile-lower mobile-tab-${profileTab}">
        <div class="mobile-section-tabs profile-mobile-tabs" role="tablist" aria-label="基础档案分区">
          <button type="button" class="mobile-section-tab ${profileTab === 'appearance' ? 'is-active' : ''}" role="tab" aria-selected="${profileTab === 'appearance'}" data-action="switch-profile-tab" data-tab="appearance">${esc(uiLabel('UI-PR-TAB-APPEARANCE', '外貌与立绘'))}</button>
          <button type="button" class="mobile-section-tab ${profileTab === 'background' ? 'is-active' : ''}" role="tab" aria-selected="${profileTab === 'background'}" data-action="switch-profile-tab" data-tab="background">${esc(uiLabel('UI-PR-TAB-BACKGROUND', '背景'))}</button>
          <button type="button" class="mobile-section-tab ${profileTab === 'journal' ? 'is-active' : ''}" role="tab" aria-selected="${profileTab === 'journal'}" data-action="switch-profile-tab" data-tab="journal">${esc(uiLabel('UI-PR-TAB-JOURNAL', '冒险记录'))} (${c.journal.length})</button>
        </div>
        <div class="profile-grid">
          <section class="panel story-panel story-appearance">
            <div class="panel-title-row" style="margin-bottom:13px"><h2 class="panel-title"><span class="title-icon">${icon('profile')}</span>${esc(uiLabel('UI-PR-SECTION-APPEARANCE', '外貌'))}${helpDetails('PR-12', { className: 'ui-help-inline', title: '查看外貌写作提示' })}</h2></div>
            ${appearanceGalleryHtml}
            <textarea id="profileAppearance" class="textarea" data-bind="profile.appearance" aria-label="外貌">${esc(p.appearance)}</textarea>
          </section>
          <section class="panel story-panel story-background">
            <div class="panel-title-row" style="margin-bottom:13px"><h2 class="panel-title"><span class="title-icon">${icon('scroll')}</span>${esc(uiLabel('UI-PR-SECTION-BACKGROUND', '背景'))}${helpDetails('PR-13', { className: 'ui-help-inline', title: '查看背景写作提示' })}</h2></div>
            <textarea id="profileBackground" class="textarea" data-bind="profile.background" aria-label="背景">${esc(p.background)}</textarea>
          </section>
        </div>

        <section class="panel section-gap journal-panel">
          <div class="panel-title-row"><div><p class="panel-kicker">CHRONICLE</p><h2 class="panel-title"><span class="title-icon">${icon('edit')}</span>${esc(uiLabel('UI-PR-SECTION-JOURNAL', '冒险记录'))}${helpDetails('PR-15', { className: 'ui-help-inline', title: '查看冒险记录说明' })}</h2></div><button type="button" class="btn btn-soft btn-sm" data-action="add-journal">${icon('plus')}${esc(uiLabel('UI-PR-ADD-JOURNAL', '添加一条记录'))}</button></div>
          ${c.journal.length ? `<div class="journal-list">${journalRows}</div>` : `<div class="empty-inline">${icon('edit')}<span>${esc(uiCopy('PR-16'))}</span></div>`}
        </section>
      </div>
    </section>`;
  }

  // ------------------------------------------------------------------------
  // Attributes
  // ------------------------------------------------------------------------

  function renderAttrTiles(d, selectedKey) {
    return ATTR_DEFS.map(def => {
      const a = d.attrs[def.key];
      const isPool = def.key === 'intelligence' && d.intelligence.enabled;
      const transcendent = Boolean(a.transcendent);
      const tileTitle = isPool ? uiCopy('A-03') : uiCopy('A-02', 0, { 属性: def.label });
      const totalHtml = isPool
        ? `<span class="attr-tile-total is-pool" title="当前智力 / 智力上限"><span data-live="intelligence.current">${fmt(d.intelligence.current)}</span><span class="attr-pool-slash">/</span><span data-live="intelligence.max">${fmt(d.intelligence.max)}</span></span>`
        : `<span class="attr-tile-total" data-live="attr.${def.key}.total">${fmt(a.total)}</span>`;
      return `<button type="button" class="attr-tile ${isPool ? 'is-pool' : ''} ${transcendent ? 'is-transcendent' : ''} ${def.key === selectedKey ? 'active' : ''}" data-action="select-attr" data-key="${def.key}" aria-haspopup="dialog" aria-label="编辑${def.label}属性明细${transcendent ? '，超凡属性，检定使用 D100' : ''}${isPool ? `，当前 ${fmt(d.intelligence.current)} / 上限 ${fmt(d.intelligence.max)}` : ''}" title="${esc(tileTitle)}">
        <span class="attr-tile-name">${def.label}${transcendent ? `<span class="transcendent-badge" title="${esc(uiCopy('GR-03'))}">超凡 · D100</span>` : ''}</span>
        ${totalHtml}
        <span class="attr-tile-talent">天赋 <b data-live="attr.${def.key}.talent">${fmt(a.talent)}</b><span class="extra-mark" data-live="attr.${def.key}.extraMark">${a.extra ? ' · 增减 ' + (a.extra > 0 ? '+' : '') + fmt(a.extra) : ''}</span><span class="extra-mark bonus-mark" data-live="attr.${def.key}.bonusMark">${a.skillBonus ? ' · 技能 ' + (a.skillBonus > 0 ? '+' : '') + fmt(a.skillBonus) : ''}</span></span>
      </button>`;
    }).join('');
  }

  function formulaInputHTML(item, path, label, placeholder = '数值或算式') {
    const draft = ui.formulaDrafts && ui.formulaDrafts[path];
    const raw = draft ? draft.text : item.formula ? item.formula.text : String(item.value ?? '');
    return `<input class="input formula-source-input" type="text" autocomplete="off" spellcheck="false" maxlength="500" data-formula-input="${esc(path)}" value="${esc(raw)}" placeholder="${esc(placeholder)}" aria-label="${esc(label)}">`;
  }

  function formulaIssueCopy(issue) {
    if (!issue) return '';
    const message = String(issue.message || '');
    if (issue.code === 'cycle') {
      const chain = message.replace(/^存在循环引用：/, '');
      return uiCopy('B-21', 2, { 引用链: chain }) || message;
    }
    if (issue.code === 'stale_reference') {
      const nameMatch = message.match(/引用「([^」]+)」/);
      return uiCopy('B-21', /指向其他数值/.test(message) ? 1 : 0, { 引用名: nameMatch ? nameMatch[1] : '' }) || message;
    }
    return message;
  }

  function formulaFeedbackInner(entry, draftError = '') {
    if (draftError) {
      return `<span class="formula-badge">未保存</span><span class="formula-note">${esc(draftError)}</span>`;
    }
    if (!entry) return '';
    const labels = { live: '实时', fixed: '已定值', stale: '引用失效 · 沿用上次值', invalid: '算式有误 · 沿用上次值' };
    const issue = entry.issues && entry.issues.length ? entry.issues[0] : null;
    const details = (entry.refs || []).map(ref => ref.live
      ? `${ref.name} 当前 ${fmt(ref.value)}`
      : `${ref.name} 冻结 ${fmt(ref.value)}`).join(' · ');
    let note = issue ? formulaIssueCopy(issue) : '';
    if (!note) {
      if (entry.status === 'fixed') note = entry.refs && entry.refs.length ? uiCopy('A-11') : '固定算式结果';
      else if (entry.status === 'live') note = uiCopy('A-12');
    }
    let action = '';
    if ((entry.status === 'fixed' || entry.status === 'live') && entry.refs && entry.refs.some(ref => !ref.live)) {
      action = `<button type="button" class="btn-link formula-recalc-btn" data-action="recalc-formula" data-path="${esc(entry.path)}">重算定值引用</button>`;
    } else if (entry.status === 'stale' || entry.status === 'invalid') {
      action = `<button type="button" class="btn-link formula-recalc-btn" data-action="recalc-formula" data-path="${esc(entry.path)}">重新解析</button>`;
    }
    return `<span class="formula-badge">${esc(labels[entry.status] || entry.status)}</span><span class="formula-contribution">${entry.status === 'live' || entry.status === 'fixed' ? '贡献' : '沿用'} ${fmt(entry.value)}</span>${details ? `<span class="formula-detail">${esc(details)}</span>` : ''}${note ? `<span class="formula-note">${esc(note)}</span>` : ''}${action}`;
  }

  function formulaFeedbackHTML(d, path) {
    const draft = ui.formulaDrafts && ui.formulaDrafts[path];
    if (draft) return `<div class="formula-feedback is-invalid" data-formula-status="${esc(path)}">${formulaFeedbackInner(null, draft.error)}</div>`;
    const entry = d.formulas.entries.find(item => item.path === path);
    if (!entry) return `<div class="formula-feedback" data-formula-status="${esc(path)}"></div>`;
    return `<div class="formula-feedback is-${entry.status}" data-formula-status="${esc(path)}">${formulaFeedbackInner(entry)}</div>`;
  }

  function renderFormulaHelp(d) {
    const catalog = FORMULA.buildCatalog(current);
    const groups = [
      ['attribute', '属性总值'], ['talent', '天赋小计'], ['vital', '生命 · 精神 · 智力 · 气'],
      ['special', '特殊属性'], ['custom', '自定义属性'], ['resource', '资源余额'], ['skills', '技能'], ['level', '等级'],
    ];
    const meaningFor = entry => {
      const key = String(entry.key || '');
      let index = -1;
      if (/^attr\..+\.total$/.test(key)) index = 0;
      else if (/^attr\..+\.talent$/.test(key)) index = 1;
      else if (key === 'hp.max' || key === 'sp.max') index = 2;
      else if (key === 'int.current') index = 3;
      else if (key === 'int.max') index = 4;
      else if (key === 'qi.current' || key === 'qi.max') return entry.detail || '';
      else if (key === 'skills.active') index = 5;
      else if (key === 'level') index = 6;
      return (index >= 0 ? uiCopy('A-29', index) : '') || entry.detail || '';
    };
    const seen = new Set();
    const groupHTML = groups.map(([kind, title]) => {
      const entries = catalog.entries.filter(entry => entry.kind === kind && !seen.has(entry.name) && seen.add(entry.name));
      if (!entries.length) return '';
      return `<div class="formula-ref-group"><span class="formula-ref-group-title">${esc(title)}</span><div class="formula-ref-chips">${entries.map(entry => {
        const meaning = meaningFor(entry);
        const titleText = (meaning ? meaning + '；' : '') + '当前值 ' + fmt(d.referenceValues[entry.key] ?? 0);
        return `<button type="button" class="formula-ref-chip" data-action="insert-formula-ref" data-ref="${esc(entry.name)}" title="${esc(titleText)}">${esc(entry.name)}</button>`;
      }).join('')}</div></div>`;
    }).join('');
    const helpTip = uiCopy('A-28', 0);
    const helpP1 = uiCopy('A-28', 1);
    const helpP2 = uiCopy('A-28', 2);
    return `<details class="formula-reference"><summary>可用引用与算式说明${helpTip ? ` <small>${esc(helpTip)}</small>` : ''}</summary>
      <div class="formula-reference-body">
        ${helpP1 ? `<p>${esc(helpP1)}</p>` : ''}
        ${helpP2 ? `<p>${esc(helpP2)}</p>` : ''}
        <div class="formula-ref-groups">${groupHTML}</div>
      </div>
    </details>`;
  }

  function renderAttrItemRows(items, attrKey, kind, attrLabel, d) {
    const listName = kind === 'talent' ? 'talentItems' : 'extraItems';
    const labelText = kind === 'talent' ? '天赋项' : '属性增减项';
    if (!items.length) return `<div class="empty-inline">${icon('info')}<span>${esc(uiCopy(kind === 'talent' ? 'A-09' : 'A-10'))}</span></div>`;
    return items.map((item, index) => {
      if (item.auto === true) {
        return `<div class="item-row auto-row" title="${esc(uiCopy('A-08'))}">
          <span class="item-auto-name">${icon('spark')}<span>${esc(item.name)}</span></span>
          <span class="item-auto-value">${item.value > 0 ? '+' : ''}${fmt(item.value)}</span>
          <span class="item-auto-badge">自动</span>
        </div>`;
      }
      const path = `attributes.${attrKey}.${listName}.${index}`;
      const namePlaceholder = uiCopy(kind === 'talent' ? 'A-05' : 'A-06');
      const removeLabel = item.fixed ? uiCopy('A-07') : uiLabel('UI-ATTR-REMOVE-ROW', '移除这一项');
      const removeAttrs = item.fixed ? `disabled title="${esc(removeLabel)}"` : 'title="移除这一项"';
      return `<div class="item-row${item.fixed ? ' fixed-row' : ''}">
      <input class="input item-name" type="text" data-bind="attributes.${attrKey}.${listName}.${index}.name" value="${esc(item.name)}" placeholder="${esc(namePlaceholder)}" aria-label="${attrLabel}${labelText}${index + 1}名称">
      ${formulaInputHTML(item, path, `${attrLabel}${labelText}${index + 1}数值或算式`, uiCopy('A-04'))}
      <button type="button" class="icon-btn" data-action="remove-attr-item" data-key="${attrKey}" data-kind="${kind}" data-id="${esc(item.id)}" ${removeAttrs} aria-label="${esc(removeLabel)}">${icon('trash')}</button>
      ${formulaFeedbackHTML(d, path)}
    </div>`;
    }).join('');
  }

  function renderVitalSummaryCard(kind, d) {
    const isHp = kind === 'hp';
    const v = d[kind];
    const cls = d.cls;
    const title = isHp ? '生命值' : '精神力';
    const limitLabel = isHp ? '生命值上限' : '精神力上限';
    const mainAttrKey = isHp ? 'constitution' : 'willpower';
    const accentIcon = isHp ? 'heart' : 'spark';
    const attrLabel = v.attrKey ? ATTR_LABEL[v.attrKey] : '';
    const formulaText = cls ? (isHp ? cls.hpDescription : cls.spDescription) : '';
    const cardTitle = cls ? uiCopy('A-14', 0, { 职业公式说明: formulaText }) : uiCopy('A-14', 1);
    return `<button type="button" class="vital-summary-card ${kind}" data-action="open-stat" data-kind="${isHp ? 'extraHp' : 'extraSp'}" aria-haspopup="dialog" aria-label="${limitLabel}：当前 ${fmt(v.current)} / 上限 ${fmt(v.total)}。点击调整当前值或编辑上限来源。" title="${esc(cardTitle)}">
      <span class="vital-summary-head"><span class="vs-name"><span class="vs-icon">${icon(accentIcon)}</span>${title}</span><span class="vs-action">${icon('edit')}消耗 / 回复</span></span>
      <span class="vital-summary-body">
        <strong class="vs-total"><span data-live="${kind}.current">${fmt(v.current)}</span><span class="vs-slash">/</span><span data-live="${kind}.total">${fmt(v.total)}</span></strong>
        <span class="vs-breakdown" aria-label="${limitLabel}构成">
          <span><em>${ATTR_LABEL[mainAttrKey]}×5</em> <b data-live="${kind}.base">${fmt(v.base)}</b></span>
          <span><em>天赋</em> <b data-live="${kind}.talentContribution">${fmt(v.talentContribution)}</b></span>
          ${v.attrKey ? `<span><em>${attrLabel}追加</em> <b data-live="${kind}.attrBonus">${fmt(v.attrBonus)}</b></span>` : ''}
          <span><em>额外</em> <b data-live="${kind}.extra">${fmt(v.extra)}</b></span>
          ${v.skillBonus ? `<span class="vs-bonus"><em>技能加成</em> <b data-live="${kind}.skillBonus">${fmt(v.skillBonus)}</b></span>` : ''}
          ${v.cost > 0 ? `<span class="vs-cost"><em>职业代价</em> <b data-live="${kind}.cost">−${fmt(v.cost)}</b></span>` : ''}
        </span>
      </span>
    </button>`;
  }

  function renderIntelligenceSummaryCard(d) {
    const v = d.intelligence;
    if (!v || !v.enabled) return '';
    return `<button type="button" class="vital-summary-card intelligence" data-action="open-stat" data-kind="currentIntelligence" aria-haspopup="dialog" aria-label="智力：当前 ${fmt(v.current)} / 上限 ${fmt(v.max)}。点击调整当前值，或短休、长休恢复。" title="${esc(uiCopy('A-15'))}">
      <span class="vital-summary-head"><span class="vs-name"><span class="vs-icon">${icon('skills')}</span>智力</span><span class="vs-action">${icon('edit')}消耗 / 回复</span></span>
      <span class="vital-summary-body">
        <strong class="vs-total"><span data-live="intelligence.current">${fmt(v.current)}</span><span class="vs-slash">/</span><span data-live="intelligence.max">${fmt(v.max)}</span></strong>
        <span class="vs-breakdown" aria-label="智力当前值与上限说明">
          <span><em>文明施法</em> <b>2级起</b></span>
          <span><em>已消耗</em> <b data-live="intelligence.spent">${fmt(v.spent)}</b></span>
          <span><em>检查取当前值</em></span>
        </span>
      </span>
    </button>`;
  }

  function renderQiSummaryCard(d) {
    const v = d && d.qi;
    if (!v || !v.enabled) return '';
    return `<button type="button" class="vital-summary-card qi" data-action="open-stat" data-kind="extraQi" aria-haspopup="dialog" aria-label="气 · 实劲：当前 ${fmt(v.current)} / 上限 ${fmt(v.max)}。点击调整当前值或编辑额外气上限来源。" title="${esc(uiCopy('QI-01'))}">
      <span class="vital-summary-head"><span class="vs-name"><span class="vs-icon">${icon('spark')}</span>气 · 实劲</span><span class="vs-action">${icon('edit')}消耗 / 回复</span></span>
      <span class="vital-summary-body">
        <strong class="vs-total"><span data-live="qi.current">${fmt(v.current)}</span><span class="vs-slash">/</span><span data-live="qi.max">${fmt(v.max)}</span></strong>
        <span class="vs-breakdown" aria-label="气构成">
          <span><em>基础</em> <b data-live="qi.base">${fmt(v.base)}</b></span>
          <span><em>额外</em> <b data-live="qi.extra">${fmt(v.extra)}</b></span>
          ${v.skillBonus ? `<span class="vs-bonus"><em>技能加成</em> <b data-live="qi.skillBonus">${fmt(v.skillBonus)}</b></span>` : ''}
          <span><em>已消耗</em> <b data-live="qi.spent">${fmt(v.spent)}</b></span>
        </span>
      </span>
    </button>`;
  }

  function renderTalentChoiceReminder() {
    const status = pendingTalentGrowth(current);
    if (!status) return '';
    const ruleIndex = status.cls === '武者' ? 0 : status.cls === '异能者' ? 1 : status.cls === '超级使用者' ? 2 : 3;
    const explanation = uiCopy('A-17', ruleIndex, { 点数: fmt(status.amount) });
    const pendingTip = status.pending > 1 ? uiCopy('A-18') : '';
    const heading = uiCopy('A-16', 0, { 待选次数: status.pending, 等级: status.nextLevel });
    return `<section class="talent-choice-reminder" role="alert" aria-label="升级自选天赋待选择">
      <span class="tcr-icon" aria-hidden="true">${icon('star')}</span>
      <div class="tcr-copy">
        <p class="tcr-kicker">${esc(uiLabel('UI-ATTR-TALENT-CHOICE-KICKER', 'LEVEL-UP CHOICE · 升级自选天赋'))}</p>
        <h2>${esc(heading)}</h2>
        <p>${esc(status.cls)}：${esc(explanation)}${pendingTip ? ` ${esc(pendingTip)}` : ''}</p>
      </div>
      <div class="tcr-choices" role="group" aria-label="选择要额外提升的属性">
        ${status.options.map(attrKey => `<button type="button" class="tcr-choice" data-action="choose-talent-growth" data-attr="${attrKey}" title="为 Lv.${status.nextLevel} 的升级自选天赋选择${esc(ATTR_LABEL[attrKey])}额外 +${fmt(status.amount)}"><span>${esc(ATTR_LABEL[attrKey])}</span><small>+${fmt(status.amount)}</small></button>`).join('')}
      </div>
    </section>`;
  }

  function renderAttrBoostReminder() {
    const boost = pendingAttrBoost(current);
    if (!boost || boost.blockedByTalentChoice) return '';
    const selected = Array.from(new Set((Array.isArray(ui.boostSelectedAttrs) ? ui.boostSelectedAttrs : []).filter(key => ATTR_BY_KEY[key]))).slice(0, 2);
    ui.boostSelectedAttrs = selected;
    const choices = ATTR_DEFS.map(def => {
      const snap = num(boost.snapshot[def.key]);
      const isSelected = selected.includes(def.key);
      const full = selected.length >= 2 && !isSelected;
      const preview = isSelected
        ? `<span>天赋 <b>+${fmt(boost.bonus)}</b></span><span>属性 <b>+${fmt(2 * snap + boost.bonus)}</b></span>`
        : `<span>预计属性 <b>+${fmt(snap)}</b></span>`;
      return `<button type="button" class="boost-choice-btn ${isSelected ? 'is-selected' : ''}" data-action="toggle-boost-attr" data-attr="${def.key}" aria-pressed="${isSelected}" ${full ? 'disabled' : ''} title="${isSelected ? '再次点击取消选择' : `选择${def.label}作为属性提升项`}">
        <span class="boost-choice-head"><span class="boost-choice-name">${def.label}</span><span class="boost-choice-state">${isSelected ? '已选' : '待选'}</span></span>
        <span class="boost-choice-snap">当级快照 <b>${fmt(snap)}</b></span>
        <span class="boost-preview ${isSelected ? 'is-active' : ''}">${preview}</span>
      </button>`;
    }).join('');
    const ready = selected.length === 2;
    return `<section class="attr-boost-reminder" role="alert" aria-label="属性提升待选择">
      <span class="tcr-icon" aria-hidden="true">${icon('spark')}</span>
      <div class="tcr-copy">
        <p class="tcr-kicker">${esc(uiLabel('UI-ATTR-BOOST-KICKER', 'MILESTONE BOOST · 属性提升'))}</p>
        <h2>${esc(uiLabel('UI-ATTR-BOOST-HEADING', 'Lv.' + boost.level + ' 属性提升（额外天赋 +' + fmt(boost.bonus) + '）', { 等级: boost.level, 点数: fmt(boost.bonus) }))}</h2>
        <p>${esc(uiCopy('GR-01', 0, { 点数: fmt(boost.bonus) }))}</p>
      </div>
      <div class="boost-choice-grid" role="group" aria-label="选择两项不同属性">${choices}</div>
      <div class="boost-actions">
        <span class="boost-count">已选 <b>${selected.length}</b> / 2 项不同属性</span>
        <button type="button" class="btn btn-primary btn-sm" data-action="confirm-attr-boost" ${ready ? '' : 'disabled'}>${esc(uiLabel('UI-ATTR-BOOST-CONFIRM', '确认应用 Lv.' + boost.level + ' 属性提升', { 等级: boost.level }))}</button>
      </div>
    </section>`;
  }

  function renderFarewellReminder() {
    const farewell = pendingFarewell(current);
    if (!farewell || farewell.blockedByEarlier) return '';
    const highest = new Set(Array.isArray(farewell.highestAttrs) ? farewell.highestAttrs : []);
    const ordered = ATTR_DEFS.slice().sort((a, b) => (highest.has(b.key) ? 1 : 0) - (highest.has(a.key) ? 1 : 0));
    const choices = ordered.map(def => {
      const isHighest = highest.has(def.key);
      return `<button type="button" class="farewell-choice-btn ${isHighest ? 'is-highest' : ''}" data-action="choose-farewell" data-attr="${def.key}" title="选择${def.label}成为超凡属性（+20 · D100）">
        <span class="farewell-choice-name">${def.label}${isHighest ? '<em class="farewell-highest-badge">并列最高</em>' : ''}</span>
        <strong class="farewell-choice-total">${fmt(farewell.totals[def.key])}</strong>
        <small>设为超凡属性（+20 · D100）</small>
      </button>`;
    }).join('');
    return `<section class="farewell-reminder" role="alert" aria-label="告别平凡超凡属性选择">
      <span class="tcr-icon farewell-icon" aria-hidden="true">${icon('star')}</span>
      <div class="tcr-copy">
        <p class="tcr-kicker">${esc(uiLabel('UI-ATTR-FAREWELL-KICKER', 'TRANSCENDENCE · Lv.5'))}</p>
        <h2>${esc(uiLabel('UI-ATTR-FAREWELL-HEADING', 'Lv.5 告别平凡 · 并列最高属性选择'))}</h2>
        <p>${esc(uiLabel('UI-ATTR-FAREWELL-HINT', '当前有多个并列最高属性，请选择其中 1 项作为超凡属性（+20 · D100）'))}</p>
      </div>
      <div class="farewell-choice-grid" role="group" aria-label="选择成为超凡属性的属性">${choices}</div>
    </section>`;
  }

  function renderPassiveGrowthStrip() {
    const clsName = current.profile && current.profile.cls;
    const passive = CLASS_PASSIVE_GROWTH[clsName];
    if (!passive) return '';
    const currentLevel = growthLevelOf(current.profile && current.profile.level);
    const baseLevel = Math.max(1, Math.floor(Number(current.talentGrowth && current.talentGrowth.baseLevel) || 1));
    if (!(currentLevel >= 1 && baseLevel <= currentLevel)) return '';
    const attrs = passive.attrs.map(key => ATTR_LABEL[key]).join('/');
    const specials = passive.specials.map(sp => `${sp.label} +${fmt(currentLevel)}`).join('，');
    const passiveName = uiLabel(clsName === '武者' ? 'UI-ATTR-PASSIVE-MINGJIN' : 'UI-ATTR-PASSIVE-XIUXING', passive.name);
    const summary = `${passiveName} · ${clsName} Lv.${currentLevel}：${attrs} +${fmt(currentLevel)}²，${specials}`;
    const hint = uiCopy('GR-04', clsName === '武者' ? 0 : 1);
    return `<section class="passive-growth-strip" aria-label="${esc(passive.name)}自动生效摘要">
      <span class="passive-growth-icon" aria-hidden="true">${icon('star')}</span>
      <div class="passive-growth-copy"><strong>${esc(summary)}</strong>${hint ? `<p>${esc(hint)}</p>` : ''}</div>
    </section>`;
  }

  function renderAttributeGrowthReminders() {
    const html = [
      renderTalentChoiceReminder(),
      renderAttrBoostReminder(),
      renderFarewellReminder(),
      renderKnowledgeGrowthReminder(),
      renderPassiveGrowthStrip(),
    ].filter(Boolean).join('');
    return html ? `<div class="growth-reminder-stack">${html}</div>` : '';
  }

  function knowledgeGrowthChoiceInfo(name, profGain, newMeta = 'Lv.1') {
    const owned = findKnowledgeEntry(current, name);
    if (owned) {
      const lvRaw = parseKnowledgeLevelNum(owned.level);
      const lv = lvRaw === null ? 1 : lvRaw;
      const meta = `当前 Lv.${lv} (熟练度 ${fmt(owned.proficiency)}) → +${fmt(profGain)}`;
      return {
        owned: true,
        html: `<span class="kg-choice-name">${esc(name)}</span><span class="kg-choice-meta">${esc(meta)}</span>`,
        label: `${name} ${meta}`,
      };
    }
    return {
      owned: false,
      html: `<span class="kg-choice-name">+ 习得 ${esc(name)}</span><span class="kg-choice-meta">${esc(newMeta)}</span>`,
      label: `习得 ${name} ${newMeta}`,
    };
  }

  function renderKnowledgeGrowthReminder() {
    const status = pendingKnowledgeGrowth(current);
    if (!status) return '';
    const cls = CLASS_BY_NAME[status.cls] || null;
    const rule = status.rule || CLASS_KNOWLEDGE_GROWTH_RULES[status.cls] || null;
    if (!cls || !rule) return '';
    const profGain = Number(rule.profGain) || 0;
    const skipButton = `<button type="button" class="kg-skip-btn" data-action="skip-knowledge-growth">跳过本级（已手动记录）</button>`;
    let body = '';
    if (rule.mode === 'super') {
      const draft = status.draft && Number(status.draft.level) === status.nextLevel
        ? status.draft
        : { level: status.nextLevel, step1Done: false, step2Done: false, step3Done: false, step1Name: '', step2Name: '', step3Name: '' };
      const activeStep = !draft.step1Done ? 1 : (!draft.step2Done ? 2 : 3);
      const pills = `<div class="kg-step-pills" role="group" aria-label="超级使用者学识增长三步">${[
        { n: 1, done: Boolean(draft.step1Done), label: '① 本职 +50', name: draft.step1Name },
        { n: 2, done: Boolean(draft.step2Done), label: '② 他职 +50', name: draft.step2Name },
        { n: 3, done: Boolean(draft.step3Done), label: '③ 新学 1 项战职知识', name: draft.step3Name },
      ].map(step => `<span class="kg-step-pill ${step.done ? 'is-done' : ''} ${activeStep === step.n ? 'is-active' : ''}">${step.done ? '✓ ' : ''}${esc(step.label)}${step.done && step.name ? ` · ${esc(step.name)}` : ''}</span>`).join('')}</div>`;
      let stepHtml = '';
      if (activeStep === 1) {
        const ownList = Array.isArray(cls.knowledge) ? cls.knowledge : [];
        const buttons = ownList.map(name => {
          const info = knowledgeGrowthChoiceInfo(name, profGain, `Lv.1 · 新学 +${fmt(profGain)} 熟练度`);
          return `<button type="button" class="kg-choice-btn ${info.owned ? 'is-owned' : ''}" data-action="choose-knowledge-growth" data-step="1" data-name="${esc(name)}" title="${esc(info.label)}">${info.html}</button>`;
        }).join('');
        stepHtml = `<div class="kg-step-copy"><strong>第 1 步 · 选择一个超级使用者专业知识</strong><span>已掌握 +${fmt(profGain)} 熟练度；未掌握则新学 Lv.1 并 +${fmt(profGain)} 熟练度。</span></div>${buttons ? `<div class="kg-choice-grid">${buttons}</div>` : `<p class="kg-empty-note">当前没有可选的超级使用者专业知识，可点击「跳过本级」。</p>`}`;
      } else if (activeStep === 2) {
        const groups = REF.classes
          .filter(item => item && item.name && item.name !== status.cls && Array.isArray(item.knowledge) && item.knowledge.length)
          .map(item => {
            const buttons = item.knowledge.map(name => {
              const info = knowledgeGrowthChoiceInfo(name, profGain, `Lv.1 · 新学 +${fmt(profGain)} 熟练度`);
              return `<button type="button" class="kg-choice-btn ${info.owned ? 'is-owned' : ''}" data-action="choose-knowledge-growth" data-step="2" data-class="${esc(item.name)}" data-name="${esc(name)}" title="${esc(info.label)}">${info.html}</button>`;
            }).join('');
            return `<div class="kg-class-group"><div class="kg-class-group-title">${esc(item.name)}</div><div class="kg-choice-grid">${buttons}</div></div>`;
          }).join('');
        stepHtml = `<div class="kg-step-copy"><strong>第 2 步 · 选择一个其他战职的专业知识</strong><span>已掌握 +${fmt(profGain)} 熟练度；未掌握则新学 Lv.1 并 +${fmt(profGain)} 熟练度。</span></div>${groups ? `<div class="kg-class-groups">${groups}</div>` : `<p class="kg-empty-note">暂无可选的其他战职专业知识，可点击「跳过本级」。</p>`}`;
      } else {
        const groups = REF.classes
          .filter(item => item && item.name && Array.isArray(item.knowledge) && item.knowledge.length)
          .map(item => {
            const buttons = item.knowledge.map(name => {
              const owned = findKnowledgeEntry(current, name);
              if (owned) {
                const lvRaw = parseKnowledgeLevelNum(owned.level);
                const lv = lvRaw === null ? 1 : lvRaw;
                return `<button type="button" class="kg-choice-btn is-owned" data-action="choose-knowledge-growth" data-step="3" data-class="${esc(item.name)}" data-name="${esc(name)}" disabled><span class="kg-choice-name">${esc(name)}</span><span class="kg-choice-meta">已掌握 Lv.${esc(lv)}</span></button>`;
              }
              return `<button type="button" class="kg-choice-btn" data-action="choose-knowledge-growth" data-step="3" data-class="${esc(item.name)}" data-name="${esc(name)}"><span class="kg-choice-name">+ 习得 ${esc(name)}</span><span class="kg-choice-meta">Lv.1</span></button>`;
            }).join('');
            return `<div class="kg-class-group"><div class="kg-class-group-title">${esc(item.name)}</div><div class="kg-choice-grid">${buttons}</div></div>`;
          }).join('');
        stepHtml = `<div class="kg-step-copy"><strong>第 3 步 · 习得 1 个新的战职专业知识 Lv.1</strong><span>点击任意尚未掌握的战职知识，完成后自动记为 Lv.${status.nextLevel} 学识增长已完成。</span></div>${groups ? `<div class="kg-class-groups">${groups}</div>` : `<p class="kg-empty-note">所有战职知识都已掌握，可点击「跳过本级」。</p>`}`;
      }
      body = `<div class="kg-super-flow">${pills}${stepHtml}</div>`;
    } else {
      const knowledgeList = Array.isArray(cls.knowledge) ? cls.knowledge : [];
      const buttons = knowledgeList.map(name => {
        const info = knowledgeGrowthChoiceInfo(name, profGain, 'Lv.1');
        return `<button type="button" class="kg-choice-btn ${info.owned ? 'is-owned' : ''}" data-action="choose-knowledge-growth" data-step="1" data-name="${esc(name)}" title="${esc(info.label)}">${info.html}</button>`;
      }).join('');
      body = `<div class="kg-choice-grid">${buttons || '<span class="kg-empty-note">本职业暂无专业知识条目，可点击「跳过本级」。</span>'}</div>`;
    }
    return `<section class="knowledge-growth-reminder" role="alert" aria-label="职业学识增长待选择">
      <div class="kg-head">
        <span class="tcr-icon kg-icon" aria-hidden="true">${icon('scroll')}</span>
        <div class="tcr-copy">
          <p class="tcr-kicker">LEVEL-UP KNOWLEDGE · Lv.${status.nextLevel} 学识增长</p>
          <h2>${esc(`Lv.${status.nextLevel} 职业学识增长待选择（剩余 ${status.pending} 级）`)}</h2>
          ${cls.knowledgeGuide ? `<p>${esc(cls.knowledgeGuide)}</p>` : ''}
        </div>
        ${skipButton}
      </div>
      <div class="kg-body">${body}</div>
    </section>`;
  }

  function renderOriginKnowledgeCard(originMeta) {
    const head = `<div class="ref-note-head">${icon('flag')}故乡初始知识${originMeta ? ' · ' + esc(originMeta.name) : ''}</div>`;
    if (!originMeta) {
      return `<div class="ref-note">${head}<p>${esc(copyLine('A-23', 0))}</p></div>`;
    }
    const pickerActive = isOriginKnowledgePickerActive(current);
    if (!pickerActive) {
      return `<div class="ref-note origin-knowledge-ref is-readonly">
        <div class="ref-note-head-row">${head}<button type="button" class="btn-link kg-reopen-btn" data-action="reopen-origin-knowledge-picker">重新展开点选</button></div>
        <p>${esc(originMeta.guide || copyLine('A-23', 0))}</p>
      </div>`;
    }
    const rule = parseOriginKnowledgeGuide(originMeta);
    const mode = rule.levelModes.includes(ui.originKnowledgeMode) ? ui.originKnowledgeMode : rule.defaultMode;
    const defaults = Array.isArray(rule.defaults) ? rule.defaults : [];
    const choices = Array.isArray(rule.choices) ? rule.choices : [];
    const allDefaultsOwned = defaults.length > 0 && defaults.every(item => Boolean(findKnowledgeEntry(current, item.name)));
    const defaultChips = defaults.map(item => {
      const owned = findKnowledgeEntry(current, item.name);
      return `<button type="button" class="knowledge-pick-chip is-origin-pick ${owned ? 'is-owned' : ''}" data-action="pick-origin-knowledge" data-name="${esc(item.name)}" title="${owned ? `已掌握「${esc(item.name)}」${esc(formatKnowledgeLevel(item.level))}` : `点击加入默认知识「${esc(item.name)}」${esc(formatKnowledgeLevel(item.level))}`}"><span class="knowledge-pick-name">${owned ? '✓ ' : ''}${esc(item.name)}</span><span class="knowledge-pick-meta">${esc(formatKnowledgeLevel(item.level))}</span></button>`;
    }).join('');
    const choiceChips = choices.map(name => {
      const owned = findKnowledgeEntry(current, name);
      const lvRaw = owned ? parseKnowledgeLevelNum(owned.level) : null;
      const meta = owned ? formatKnowledgeLevel(lvRaw === null ? 1 : lvRaw) : '';
      return `<button type="button" class="knowledge-pick-chip ${owned ? 'is-owned' : ''}" data-action="pick-origin-knowledge" data-name="${esc(name)}" title="${owned ? `按当前档位升级「${esc(name)}」` : `点击加入「${esc(name)}」`}"><span class="knowledge-pick-name">${owned ? '✓ ' : '+ '}${esc(name)}</span>${owned ? `<span class="knowledge-pick-meta">${esc(meta)}</span>` : ''}</button>`;
    }).join('');
    const modeBar = rule.levelModes.length > 1
      ? `<div class="knowledge-mode-bar" role="group" aria-label="加入档位">${rule.levelModes.map(item => `<button type="button" class="knowledge-mode-pill ${item === mode ? 'is-active' : ''}" data-action="set-origin-knowledge-mode" data-mode="${esc(item)}" aria-pressed="${item === mode}">${esc(item)}</button>`).join('')}</div>`
      : '';
    const singleMode = rule.levelModes.length === 1 ? `<span class="knowledge-mode-single">加入档位：${esc(mode)}</span>` : '';
    const defaultsBlock = defaults.length
      ? `<div class="kg-origin-block"><button type="button" class="btn btn-soft btn-sm knowledge-default-all" data-action="apply-origin-default-knowledge" ${allDefaultsOwned ? 'disabled' : ''}>${allDefaultsOwned ? '默认知识已全部加入' : `一键加入默认初始知识（${defaults.length} 项）`}</button><div class="knowledge-pick-grid">${defaultChips}</div></div>`
      : '';
    const choicesBlock = (choices.length || rule.allowCustom)
      ? `<div class="kg-origin-block">${modeBar}${singleMode}${choices.length ? `<div class="knowledge-pick-grid">${choiceChips}</div>` : ''}${rule.allowCustom ? `<div class="knowledge-custom-add"><input id="originCustomKnowledgeInput" class="input" type="text" placeholder="输入其他知识名称，按当前档位直接写入知识表" aria-label="自定义初始知识名称" maxlength="60" autocomplete="off"><button type="button" class="btn btn-soft btn-sm" data-action="add-origin-custom-knowledge">加入</button></div>` : ''}</div>`
      : '';
    const guideDetails = originMeta.guide
      ? `<details class="kg-guide-details"><summary>规则原文 / 故乡初始知识说明</summary><p>${esc(originMeta.guide)}</p></details>`
      : '';
    const fallbackNote = !defaults.length && !choices.length && !rule.allowCustom
      ? `<p>${esc(originMeta.guide || copyLine('A-23', 0))}</p>`
      : '';
    const doneFooter = `<div class="kg-origin-foot"><span>建卡阶段快捷点选 · 选完后可收起为纯参考</span><button type="button" class="btn btn-primary btn-sm" data-action="dismiss-origin-knowledge-picker">${icon('check')}完成初始知识选择</button></div>`;
    return `<div class="ref-note origin-knowledge-ref is-picking">${head}${guideDetails}${defaultsBlock}${choicesBlock}${fallbackNote}${doneFooter}</div>`;
  }

  function renderKnowledgeLevel(value) { return esc(knowledgeLevelText(value)); }

  function renderAttributes() {
    const c = current;
    const d = computeCharacter(c);
    const attrKey = ATTR_BY_KEY[ui.selectedAttr] ? ui.selectedAttr : 'strength';
    ui.selectedAttr = attrKey;
    const cls = d.cls;
    const originMeta = ORIGIN_BY_NAME[c.profile.origin] || null;

    const minorButtons = SPECIAL_MINOR.map(s => `<button type="button" class="special-mini" data-action="open-stat" data-kind="special" data-key="${s.key}" title="编辑「${s.label}」的来源">
      <span class="special-mini-icon">${icon(s.icon)}</span><span class="special-mini-copy"><span>${s.label}</span><strong data-live="special.${s.key}">${fmt(d.specials[s.key])}</strong></span><span class="special-mini-edit">${icon('edit')}</span>
    </button>`).join('');

    const matrixRows = DAMAGE_TYPES.map(type => {
      const drKey = 'dr_' + type.key;
      const dbKey = 'db_' + type.key;
      return `<tr><td><span class="damage-type-dot ${type.key}" aria-hidden="true"></span>${type.label}</td>
        <td class="dr-col"><button type="button" class="special-cell ${d.specials[drKey] ? 'has-value' : ''}" data-action="open-stat" data-kind="special" data-key="${drKey}" aria-label="编辑${type.label}减伤来源"><span data-live="special.${drKey}">${fmt(d.specials[drKey])}</span>${icon('edit')}</button></td>
        <td class="db-col"><button type="button" class="special-cell ${d.specials[dbKey] ? 'has-value' : ''}" data-action="open-stat" data-kind="special" data-key="${dbKey}" aria-label="编辑${type.label}增伤来源"><span data-live="special.${dbKey}">${fmt(d.specials[dbKey])}</span>${icon('edit')}</button></td></tr>`;
    }).join('');

    const customAttrIndices = c.customAttrs.map((attr, index) => index).filter(index => isCustomAttrActive(c.customAttrs[index], index));
    const customCards = customAttrIndices.map(index => {
      const customAttr = c.customAttrs[index];
      return `<div class="custom-card">
        <div class="custom-card-top"><input class="input custom-name" type="text" data-bind="customAttrs.${index}.name" value="${esc(customAttr.name)}" maxlength="24" aria-label="自定义属性${index + 1}名称" title="${esc(uiCopy('A-20', 2))}"></div>
        <div class="custom-card-total"><strong data-live="custom.${index}">${fmt(d.customTotals[index])}</strong><button type="button" data-action="open-stat" data-kind="custom" data-key="${index}" aria-label="编辑${esc(customAttr.name)}的来源" title="${esc(uiCopy('A-20', 3, { 来源数量: fmt(customAttr.items.length) }))}">${icon('edit')}来源</button></div>
      </div>`;
    }).join('');
    const remainingCustomAttrs = Math.max(0, c.customAttrs.length - customAttrIndices.length);
    const customAddCard = remainingCustomAttrs > 0
      ? `<button type="button" class="custom-add-card" data-action="reveal-custom-attr" aria-label="${esc(uiLabel('UI-ATTR-ADD-CUSTOM', '+ 添加自定义属性'))}，${esc(uiLabel('UI-ATTR-ADD-CUSTOM-MORE', '还可添加 ' + remainingCustomAttrs + ' 项自定义属性', { 数量: remainingCustomAttrs }))}"><span class="custom-add-plus" aria-hidden="true">${icon('plus')}</span><span class="custom-add-copy"><strong>${esc(uiLabel('UI-ATTR-ADD-CUSTOM', '+ 添加自定义属性'))}</strong><small>${esc(uiLabel('UI-ATTR-ADD-CUSTOM-MORE', '还可添加 ' + remainingCustomAttrs + ' 项自定义属性', { 数量: remainingCustomAttrs }))}</small></span></button>`
      : '';

    const knowledgeCount = d.counts.knowledge;
    const knowledgeGrowthReminder = renderKnowledgeGrowthReminder();
    const originKnowledgeCard = renderOriginKnowledgeCard(originMeta);
    const classKnowledgeHint = cls
      ? (knowledgeGrowthReminder
        ? '<p class="kg-ref-status is-pending">当前有待选择的升级学识增长，请在上方提醒卡片中点选。</p>'
        : `<p class="kg-ref-status">与天赋提升一致：角色每升 1 级自动弹出待选卡片（当前 Lv.${Math.max(1, growthLevelOf(c.profile && c.profile.level))}，满 100 熟练度自动升 1 级）。</p>`)
      : '';
    const knowledgeRows = c.knowledge.map((item, index) => `<tr>
      <td><input class="input" type="text" data-bind="knowledge.${index}.name" value="${esc(item.name)}" placeholder="${esc(copyLine('A-21', 0))}" aria-label="知识${index + 1}名称"></td>
      <td><input class="input input-level" type="text" data-bind="knowledge.${index}.level" value="${esc(item.level)}" placeholder="${esc(copyLine('A-21', 1))}" aria-label="知识${index + 1}等级"></td>
      <td><input class="input input-number input-prof" type="number" step="any" inputmode="decimal" data-bind="knowledge.${index}.proficiency" data-num="true" value="${inputNum(item.proficiency)}" placeholder="0" aria-label="知识${index + 1}熟练度"></td>
      <td><button type="button" class="icon-btn" data-action="remove-knowledge" data-id="${esc(item.id)}" aria-label="移除${esc(item.name || '这一项知识')}" title="移除这一项知识">${icon('trash')}</button></td>
    </tr>`).join('');

    const knowledgeBody = c.knowledge.length
      ? `<div class="knowledge-table-wrap"><table class="knowledge-table"><thead><tr><th>知识</th><th>知识等级</th><th>熟练度</th><th aria-label="操作"></th></tr></thead><tbody>${knowledgeRows}</tbody></table></div>`
      : `<div class="knowledge-empty"><div class="knowledge-empty-copy">${icon('scroll')}<span>${esc(uiCopy('A-22'))}</span></div><button type="button" class="btn btn-soft btn-sm" data-action="add-knowledge">${icon('plus')}${esc(uiLabel('UI-ATTR-ADD-FIRST-KNOWLEDGE', '添加第一项知识'))}</button></div>`;

    const costAlerts = [];
    if (d.hp.costExceeded) { const text = uiCopy('A-19', 0, { 代价: fmt(d.hp.cost), 支付前上限: fmt(d.hp.beforeCost) }); if (text) costAlerts.push(text); }
    if (d.sp.costExceeded) { const text = uiCopy('A-19', 1, { 代价: fmt(d.sp.cost), 支付前上限: fmt(d.sp.beforeCost) }); if (text) costAlerts.push(text); }
    const attrTab = ['special', 'knowledge', 'reference'].includes(ui.attrMobileTab) ? ui.attrMobileTab : 'special';
    const attrMobileTabs = `<div class="mobile-section-tabs attr-mobile-tabs" role="tablist" aria-label="属性成长分区">
      <button type="button" class="mobile-section-tab ${attrTab === 'special' ? 'is-active' : ''}" role="tab" aria-selected="${attrTab === 'special'}" data-action="switch-attr-tab" data-tab="special">${esc(uiLabel('UI-ATTR-TAB-SPECIAL', '特殊与自定义'))}</button>
      <button type="button" class="mobile-section-tab ${attrTab === 'knowledge' ? 'is-active' : ''}" role="tab" aria-selected="${attrTab === 'knowledge'}" data-action="switch-attr-tab" data-tab="knowledge">${esc(uiLabel('UI-ATTR-TAB-KNOWLEDGE', '知识'))} (${knowledgeCount})</button>
      <button type="button" class="mobile-section-tab ${attrTab === 'reference' ? 'is-active' : ''}" role="tab" aria-selected="${attrTab === 'reference'}" data-action="switch-attr-tab" data-tab="reference">${esc(uiLabel('UI-ATTR-TAB-REFERENCE', '规则参考'))}</button>
    </div>`;
    return `<section class="page page-attributes">
      ${pageHead(uiLabel('UI-ATTR-PAGE-EYEBROW', 'ATTRIBUTES & GROWTH'), uiLabel('UI-ATTR-PAGE-TITLE', '属性成长'), 'A-01')}
      ${renderAttributeGrowthReminders()}
      <section class="panel attr-core-panel" aria-label="${esc(uiLabel('UI-ATTR-CORE-OVERVIEW', '核心属性总览'))}">
        <div class="attr-core-grid">
          <div class="attr-tiles" role="group" aria-label="${esc(uiLabel('UI-ATTR-BASIC-ARIA', '七项基础属性，点击编辑明细'))}">${renderAttrTiles(d, attrKey)}</div>
          <div class="vital-summary-grid ${d.intelligence.enabled ? 'has-intelligence' : ''} ${d.qi && d.qi.enabled ? 'has-qi' : ''}" aria-label="生命值、精神力${d.intelligence.enabled ? '与智力' : ''}${d.qi && d.qi.enabled ? '与气' : ''}（当前 / 上限），点击调整当前值或编辑上限来源">
            ${renderVitalSummaryCard('hp', d)}
            ${renderVitalSummaryCard('sp', d)}
            ${renderIntelligenceSummaryCard(d)}
            ${renderQiSummaryCard(d)}
          </div>
        </div>
      </section>
      ${costAlerts.length ? `<div class="skill-cost-alert" role="alert">${icon('info')}<div><strong>技能代价超过当前上限</strong>${costAlerts.map(text => `<p>${esc(text)}</p>`).join('')}</div></div>` : ''}

      <div class="attr-lower-shell mobile-tab-${attrTab}">
        ${attrMobileTabs}
        <div class="attr-lower-grid">
          <section class="panel special-panel">
            <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('shield')}</span>${esc(uiLabel('UI-ATTR-SEC-SPECIAL', '特殊属性'))}</h2><span class="chip">${esc(uiCopy('A-20', 0))}</span></div>
            <div class="special-wrap">
              <div class="special-primary">${minorButtons}</div>
              <div class="special-matrix-wrap"><table class="special-matrix"><thead><tr><th>伤害类型</th><th>减伤</th><th>增伤</th></tr></thead><tbody>${matrixRows}</tbody></table></div>
            </div>
          </section>
          <section class="panel custom-panel">
            <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('bookmark')}</span>${esc(uiLabel('UI-ATTR-SEC-CUSTOM', '自定义属性'))}</h2><span class="chip">${esc(uiCopy('A-20', 1))}</span></div>
            <div class="custom-grid">${customCards}${customAddCard}</div>
          </section>
        </div>

        <section class="panel knowledge-section" id="knowledge">
          ${knowledgeGrowthReminder ? `<div class="knowledge-growth-inline">${knowledgeGrowthReminder}</div>` : ''}
          <div class="panel-title-row"><div><p class="panel-kicker">KNOWLEDGE</p><h2 class="panel-title"><span class="title-icon">${icon('scroll')}</span>${esc(uiLabel('UI-ATTR-SEC-KNOWLEDGE', '知识'))} <span class="chip" data-live="count.knowledge">${knowledgeCount} 项</span></h2></div><button type="button" class="btn btn-soft btn-sm" data-action="add-knowledge">${icon('plus')}${esc(uiLabel('UI-ATTR-ADD-KNOWLEDGE', '添加知识'))}</button></div>
          <div class="knowledge-layout">
            <div>${knowledgeBody}</div>
            <aside class="knowledge-reference" aria-label="知识与天赋规则参考">
              ${originKnowledgeCard}
              <div class="ref-note class-growth-ref"><div class="ref-note-head">${icon('traits')}职业学识增长${cls ? ' · ' + esc(cls.name) : ''}</div><p>${cls ? esc(cls.knowledgeGuide) : esc(copyLine('A-23', 1))}</p>${classKnowledgeHint}${cls && Array.isArray(cls.knowledge) && cls.knowledge.length ? `<div class="chips-row" style="margin-top:8px">${cls.knowledge.map(k => `<span class="chip">${esc(k)}</span>`).join('')}</div>` : ''}</div>
            </aside>
          </div>
        </section>
      </div>
    </section>`;
  }

  function renderAttrDialog() {
    const key = ui.attrEditor;
    const dialog = $('#attrDialog');
    if (!key || !ATTR_BY_KEY[key] || !current.attributes[key]) { dialog.innerHTML = ''; return; }
    const def = ATTR_BY_KEY[key];
    const d = computeCharacter(current);
    const a = d.attrs[key];
    const attr = current.attributes[key];
    const cls = d.cls;
    const transcendent = Boolean(a.transcendent);
    const intro = uiCopy('A-24');
    const noProfessionRule = uiCopy('A-27');
    dialog.innerHTML = `<div class="modal-card">
      <div class="modal-head"><div><p class="eyebrow">${esc(uiLabel('UI-ATTR-DIALOG-EYEBROW', 'ATTRIBUTE EDITOR · 属性明细'))}</p><h2>${esc(uiLabel('UI-ATTR-DIALOG-TITLE', '编辑「' + def.label + '」', { 属性: def.label }))}${transcendent ? `<span class="transcendent-badge">超凡属性 · D100</span>` : ''}</h2>${intro ? `<p>${esc(intro)}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="attr-equation attr-dialog-equation"><span>计算关系</span><strong>${def.label}属性总值 <span data-live="attr.${key}.total">${fmt(a.total)}</span></strong><span class="eq-op">=</span><span class="eq-pill talent">天赋总值 <span data-live="attr.${key}.talent">${fmt(a.talent)}</span></span><span class="eq-op">+</span><span class="eq-pill extra">属性增减合计 <span data-live="attr.${key}.extra">${fmt(a.extra)}</span></span>${a.skillBonus ? `<span class="eq-op">+</span><span class="eq-pill bonus">技能加成 <span data-live="attr.${key}.skillBonus">${fmt(a.skillBonus)}</span></span>` : ''}</div>
        <div class="attr-groups attr-dialog-groups">
          <div class="attr-group talent-group">
            <div class="attr-group-head"><h3>${icon('star')}${esc(uiLabel('UI-ATTR-GROUP-TALENT', '天赋构成'))}${helpDetails('A-25', { className: 'ui-help-inline', title: '查看天赋构成说明' })}</h3><span class="attr-kind-badge talent">同时加天赋与属性</span></div>
            <div class="item-rows" style="margin-top:8px">${renderAttrItemRows(attr.talentItems, key, 'talent', def.label, d)}</div>
            <button type="button" class="btn btn-ghost btn-sm add-row" data-action="add-attr-item" data-key="${key}" data-kind="talent">${icon('plus')}${esc(uiLabel('UI-ATTR-ADD-TALENT', '添加天赋项'))}</button>
          </div>
          <div class="attr-group extra-group">
            <div class="attr-group-head"><h3>${icon('arrow')}${esc(uiLabel('UI-ATTR-GROUP-EXTRA', '属性增减项'))}${helpDetails('A-26', { className: 'ui-help-inline', title: '查看属性增减项说明' })}</h3><span class="attr-kind-badge extra">仅改属性值</span></div>
            <div class="item-rows" style="margin-top:8px">${renderAttrItemRows(attr.extraItems, key, 'extra', def.label, d)}${renderSkillBonusRows('attr.' + key, d)}</div>
            <button type="button" class="btn btn-ghost btn-sm add-row" data-action="add-attr-item" data-key="${key}" data-kind="extra">${icon('plus')}${esc(uiLabel('UI-ATTR-ADD-EXTRA', '添加属性增减项'))}</button>
          </div>
        </div>
        ${renderFormulaHelp(d)}
        <details class="rule-details"><summary>${esc(uiLabel('UI-ATTR-RULE-SUMMARY', '这个职业如何提升天赋与属性？'))} ${cls ? `<span class="chip chip-teal">${esc(cls.name)}</span>` : ''}</summary><div class="rule-details-body">${cls ? esc(cls.talentGuide) : esc(noProfessionRule)}</div></details>
        ${parseLevel(current.profile.level) >= 5 ? `<div class="transcendent-switch-row">
          ${icon('star')}
          <div><strong>${esc(uiLabel('UI-ATTR-TRANSCENDENT', '超凡属性（D100）'))}</strong><span>${esc(uiCopy('GR-03'))}</span></div>
          <button type="button" class="btn btn-soft btn-sm" data-action="set-transcendent-attr" data-key="${key}" ${transcendent ? 'disabled' : ''}>${transcendent ? esc(uiLabel('UI-ATTR-TRANSCENDENT-DONE', '当前为超凡属性（D100）')) : esc(uiLabel('UI-ATTR-TRANSCENDENT-BTN', '设为超凡属性（告别平凡）'))}</button>
        </div>` : ''}
      </div>
      <div class="modal-foot"><span class="skill-foot-note">${icon('check')}即时计算 · 自动保存到角色卡后端</span><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div>
    </div>`;
  }

  function openAttrDialog(key) {
    if (!ATTR_BY_KEY[key] || !current.attributes[key]) return;
    const statDialog = $('#statDialog');
    if (statDialog && statDialog.open) statDialog.close();
    ui.statEditor = null; ui.ledgerEditor = null;
    ui.selectedAttr = key;
    ui.attrEditor = key;
    ui.statEditor = null; ui.ledgerEditor = null;
    $$('.attr-tile[data-action="select-attr"]').forEach(tile => {
      const active = tile.dataset.key === key;
      tile.classList.toggle('active', active);
    });
    renderAttrDialog();
    const dialog = $('#attrDialog');
    if (!dialog.open) dialog.showModal();
  }

  // ------------------------------------------------------------------------
  // ------------------------------------------------------------------------
  // Skill effects: mentioned values, formulas and attribute bonuses
  // ------------------------------------------------------------------------
  const EMPTY_EFFECTS = { mentions: [], calcs: [], bonuses: [], orphans: [] };
  const EMPTY_BONUSES = { attributes: {}, specials: {}, hp: [], sp: [], customs: {}, rows: [] };

  /** Approved copy when it exists, otherwise a short built-in label so the interface never shows blanks. */
  function copyOr(id, index, fallback, vars) {
    const blocks = UI_COPY[id];
    if (Array.isArray(blocks) && blocks[index] !== undefined) return uiCopy(id, index, vars);
    return fallback;
  }

  function signed(value) {
    const n = round(value);
    return (n > 0 ? '+' : '') + fmt(n);
  }

  function resolveSkillEffectsFor(skill) {
    if (!SKILL_TOOLS.resolveSkillEffects) return EMPTY_EFFECTS;
    return SKILL_TOOLS.resolveSkillEffects(skill, SKILL_PROFESSIONS, { catalog: FORMULA.buildCatalog(current), character: current });
  }

  function collectSkillBonusesFor(c = current) {
    return SKILL_TOOLS.collectSkillBonuses ? SKILL_TOOLS.collectSkillBonuses(c, SKILL_PROFESSIONS) : EMPTY_BONUSES;
  }

  function skillBonusEntry(derived, path) {
    return derived.formulas.entries.find(entry => entry.path === path) || null;
  }

  /** Rows the card currently applies for one target (attr.x / special.x / hp.max / sp.max / custom.n). */
  function skillBonusRowsFor(target, c = current) {
    return collectSkillBonusesFor(c).rows.filter(row => row.target === target);
  }

  function skillBonusTotalFor(target, derived) {
    return skillBonusRowsFor(target).reduce((total, row) => {
      const entry = skillBonusEntry(derived, row.path);
      return total + (entry ? num(entry.value) : 0);
    }, 0);
  }

  function renderSkillBonusRows(target, derived) {
    return skillBonusRowsFor(target).map(row => {
      const entry = skillBonusEntry(derived, row.path);
      const value = entry ? entry.value : 0;
      const issue = entry && entry.issues && entry.issues[0] ? entry.issues[0].message : '';
      const tip = copyOr('BN-04', 0, '来自技能「{技能名}」的属性加成；可在技能详情里单独关闭。', { 技能名: row.skillName }) + (issue ? '\n' + issue : '');
      return `<div class="item-row auto-row skill-bonus-row" title="${esc(tip)}">
        <span class="item-auto-name">${icon('spark')}<span>技能加成 · ${esc(row.skillName)}</span></span>
        <span class="item-auto-value">${esc(signed(value))}</span>
        <span class="item-auto-badge">技能</span>
      </div>`;
    }).join('');
  }

  /** Enabled, calculable bonus rows of one skill as text (敏捷 +5、护甲 +5), whether or not it is active. */
  function describeSkillBonuses(skill) {
    const catalog = FORMULA.buildCatalog(current);
    const derived = computeCharacter(current);
    return resolveSkillEffectsFor(skill).bonuses.filter(row => row.enabled && row.valid).map(row => {
      const result = FORMULA.evaluateLiveFormula(row.formula, catalog, derived.referenceValues);
      return `${row.targetLabel} ${signed(result.ok ? result.value : 0)}`;
    }).join('、');
  }

  function selectedSkillForEffects() {
    const row = getSelectedRow();
    if (!row) return null;
    const skill = row.skill || current.skills.find(s => s.id === row.id) || null;
    return skill ? { row, skill, target: skill } : null;
  }

  function findEffectRow(resolved, key) {
    return resolved.bonuses.find(row => row.key === key) || resolved.calcs.find(row => row.key === key) || null;
  }

  function setSkillOverride(skill, key, patch) {
    const overrides = skill.effectOverrides && typeof skill.effectOverrides === 'object' && !Array.isArray(skill.effectOverrides) ? { ...skill.effectOverrides } : {};
    const next = { ...(overrides[key] || {}) };
    Object.keys(patch).forEach(name => { if (patch[name] === null) delete next[name]; else next[name] = patch[name]; });
    if (Object.keys(next).length) overrides[key] = next; else delete overrides[key];
    if (Object.keys(overrides).length) skill.effectOverrides = overrides; else delete skill.effectOverrides;
  }

  function applyEffectFormula(skill, item, value) {
    if (item.origin === 'manual') {
      const entry = (skill.manualEffects || []).find(row => row.id === item.id);
      if (entry) entry.formula = value;
      return;
    }
    setSkillOverride(skill, item.key, { formula: value === item.autoFormula ? null : value });
  }

  function focusEffectFormula(key) {
    requestAnimationFrame(() => {
      const input = $$('[data-skill-effect-formula]').find(el => el.dataset.skillEffectFormula === key);
      if (input) { input.focus(); if (typeof input.select === 'function') input.select(); }
    });
  }

  /** Validate a player-written formula on a cloned card first; nothing is saved when it would break a bonus. */
  function commitSkillEffectFormula(key, text) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return false;
    const item = findEffectRow(resolveSkillEffectsFor(ctx.skill), key);
    if (!item) return false;
    const value = String(text == null ? '' : text).trim();
    if (!value) { toast('请输入算式或数值。', 'error', 3600); return false; }
    const isBonus = item.kind === 'bonus';
    const probe = clone(current);
    let derived;
    const before = new Set(computeCharacter(current).formulas.issues.map(formulaIssueSignature));
    const probeSkill = probe.skills.find(s => s.id === ctx.skill.id);
    if (probeSkill) applyEffectFormula(probeSkill, item, value);
    derived = computeCharacter(probe);
    const newIssues = derived.formulas.issues.filter(issue => issue.path.startsWith('skillBonuses.') && !before.has(formulaIssueSignature(issue)));
    if (newIssues.length) { toast('未保存：' + formulaIssueCopy(newIssues[0]), 'error', 5200); return false; }
    const catalog = FORMULA.buildCatalog(probe);
    if (isBonus) {
      const check = FORMULA.evaluateLiveFormula(value, catalog, derived.referenceValues);
      if (!check.ok) { toast('未保存：' + check.error, 'error', 5200); return false; }
    } else if (DICE_TOOLS.hasDiceSyntax && DICE_TOOLS.hasDiceSyntax(value)) {
      const check = DICE_TOOLS.evaluateDiceExpression(value, catalog, FORMULA, derived.referenceValues);
      if (!check || !check.ok) { toast('未保存：' + ((check && check.error) || '骰式无法解析'), 'error', 5200); return false; }
    } else {
      const check = FORMULA.evaluateLiveFormula(value, catalog, derived.referenceValues);
      if (!check.ok) { toast('未保存：' + check.error, 'error', 5200); return false; }
    }
    applyEffectFormula(ctx.target, item, value);
    markChanged();
    if (item.kind === 'bonus') renderRoute({ keepScroll: true }); else refreshSkillEffectsPanel();
    focusEffectFormula(key);
    return true;
  }

  /** Edit the recognised effect text itself (stored as an override; the original skill column is untouched). */
  function commitSkillEffectSnippet(key, text) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    const item = findEffectRow(resolveSkillEffectsFor(ctx.skill), key);
    if (!item) return;
    const value = String(text == null ? '' : text).trim();
    if (item.origin === 'manual') {
      updateSkillManualEffect(item.id, { label: value.slice(0, 40) });
      return;
    }
    const next = (!value || value === item.autoSnippet || (item.contextLabel && value === item.contextLabel)) ? null : value.slice(0, 200);
    setSkillOverride(ctx.target, key, { snippet: next });
    markChanged();
    refreshSkillEffectsPanel();
  }

  /** Hide an automatically recognised row without touching the skill's original text; restorable via reset. */
  function deleteSkillEffect(key) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    const item = findEffectRow(resolveSkillEffectsFor(ctx.skill), key);
    if (!item) return;
    if (item.origin === 'manual') { removeSkillManualEffect(item.id); return; }
    setSkillOverride(ctx.target, key, { deleted: true });
    markChanged();
    renderRoute({ keepScroll: true });
    toast('已删除这条识别结果；需要时可点「恢复自动识别」。', 'success', 3200);
  }

  function setSkillEffectEnabled(key, enabled) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    const item = findEffectRow(resolveSkillEffectsFor(ctx.skill), key);
    if (!item) return;
    if (item.origin === 'manual') {
      const entry = (ctx.target.manualEffects || []).find(row => row.id === item.id);
      if (entry) entry.enabled = enabled;
    } else setSkillOverride(ctx.target, key, { enabled });
    markChanged();
    renderRoute({ keepScroll: true });
  }

  function setSkillBonusMaster(enabled) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    if (enabled) delete ctx.target.bonusEnabled; else ctx.target.bonusEnabled = false;
    markChanged();
    renderRoute({ keepScroll: true });
  }

  function addSkillManualEffect(kind) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    const list = Array.isArray(ctx.target.manualEffects) ? ctx.target.manualEffects.slice() : [];
    if (list.length >= 20) { toast('手动条目最多 20 条。', 'error', 3600); return; }
    const id = uid('effect');
    list.push(kind === 'bonus'
      ? { id, kind: 'bonus', target: 'attr.strength', formula: '1', enabled: true }
      : { id, kind: 'calc', target: '', formula: '1', enabled: true });
    ctx.target.manualEffects = list;
    markChanged();
    renderRoute({ keepScroll: true });
    focusEffectFormula('manual|' + id);
  }

  function updateSkillManualEffect(id, patch) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    const entry = (ctx.target.manualEffects || []).find(row => row.id === id);
    if (!entry) return;
    Object.assign(entry, patch);
    markChanged();
    if (patch.target) renderRoute({ keepScroll: true }); else refreshSkillEffectsPanel();
  }

  function removeSkillManualEffect(id) {
    const ctx = selectedSkillForEffects();
    if (!ctx || !Array.isArray(ctx.target.manualEffects)) return;
    ctx.target.manualEffects = ctx.target.manualEffects.filter(row => row.id !== id);
    if (!ctx.target.manualEffects.length) delete ctx.target.manualEffects;
    markChanged();
    renderRoute({ keepScroll: true });
  }

  function resetSkillEffect(key) {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    setSkillOverride(ctx.target, key, { formula: null, enabled: null, snippet: null, deleted: null });
    markChanged();
    renderRoute({ keepScroll: true });
  }

  function clearSkillEffectOrphans() {
    const ctx = selectedSkillForEffects();
    if (!ctx) return;
    delete ctx.target.effectOverrides;
    markChanged();
    renderRoute({ keepScroll: true });
  }

  let skillEffectsTimer = null;
  function scheduleSkillEffectsRefresh() {
    if (activeRoute !== 'skills') return;
    if (skillEffectsTimer) clearTimeout(skillEffectsTimer);
    skillEffectsTimer = setTimeout(() => { skillEffectsTimer = null; refreshSkillEffectsPanel(); }, 320);
  }

  function refreshSkillEffectsPanel() {
    hideFloatingHelp();
    const row = getSelectedRow();
    if (row && !ui.skillEditMode && $('#skillDetail .play-settlement-panel')) {
      const activeEl = document.activeElement;
      const formulaKey = activeEl && activeEl.dataset ? activeEl.dataset.skillEffectFormula : '';
      const snippetKey = activeEl && activeEl.dataset ? activeEl.dataset.skillEffectSnippet : '';
      const selStart = activeEl && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
      const selEnd = activeEl && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;
      refreshSkillDetailOnly();
      if (formulaKey || snippetKey) {
        const attr = formulaKey ? 'data-skill-effect-formula' : 'data-skill-effect-snippet';
        const matchKey = formulaKey || snippetKey;
        const target = $$(`[${attr}]`).find(el => el.getAttribute(attr) === matchKey);
        if (target) {
          target.focus();
          if (selStart !== null && typeof target.setSelectionRange === 'function') {
            try { target.setSelectionRange(selStart, selEnd ?? selStart); } catch (ignored) {}
          }
        }
      }
      const summary = $('#skillBonusSummary');
      if (summary) summary.outerHTML = renderSkillBonusSummary(current);
      refreshLive();
      return;
    }
    const panel = $('#skillEffectsPanel');
    if (row && panel) panel.outerHTML = renderSkillEffectsPanel(row);
    const summary = $('#skillBonusSummary');
    if (summary) summary.outerHTML = renderSkillBonusSummary(current);
    refreshLive();
  }

  /** Format refs from FORMULA (name/value objects) or DICE_TOOLS (string keys) without undefined values. */
  function formatEvaluatedRefs(refs, catalog, derived) {
    if (!Array.isArray(refs) || !refs.length) return '';
    const byKey = catalog && catalog.byKey ? catalog.byKey : null;
    const entries = catalog && Array.isArray(catalog.entries) ? catalog.entries : [];
    const referenceValues = derived && derived.referenceValues ? derived.referenceValues : {};
    return refs.map(ref => {
      if (typeof ref === 'string') {
        const entry = (byKey && byKey[ref]) || entries.find(item => item && item.key === ref) || null;
        const label = entry ? (entry.label || entry.name || ref) : ref;
        const value = referenceValues[ref];
        return `${label} ${typeof value === 'number' && Number.isFinite(value) ? fmt(value) : '—'}`;
      }
      if (ref && typeof ref === 'object') {
        return `${ref.name != null ? ref.name : (ref.key || '')} ${fmt(ref.value)}`;
      }
      return String(ref);
    }).join(' · ');
  }

  /** Values a skill mentions, the formulas found in its text and the bonuses it may apply. */
  function renderSkillEffectsPanel(row) {
    if (!SKILL_TOOLS.resolveSkillEffects) return '';
    const editable = row.kind === 'skill';
    const bonusEditable = editable;
    const derived = computeCharacter(current);
    const catalog = FORMULA.buildCatalog(current);
    const resolved = resolveSkillEffectsFor(row.skill);
    const bonusRows = resolved.bonuses;
    const calcRows = resolved.calcs;
    const orphans = editable ? resolved.orphans : [];
    if (!resolved.mentions.length && !bonusRows.length && !calcRows.length && !orphans.length && !editable) return '';
    const applied = new Map(collectSkillBonusesFor().rows.map(item => [item.key, item]));
    const active = editable ? Boolean(skillEquipState(current, row.skill).active) : false;
    const masterOn = editable && row.skill.bonusEnabled !== false;
    const stateLabels = {
      auto: copyOr('AT-02', 0, '自动识别'), edited: copyOr('AT-02', 1, '已手动修改'),
      manual: copyOr('AT-02', 2, '自填'), invalid: copyOr('AT-02', 3, '无法计算'),
      deleted: copyOr('AT-14', 0, '已删除'),
    };
    const chips = resolved.mentions.map(mention => {
      const value = mention.key ? derived.referenceValues[mention.key] : undefined;
      const valueText = typeof value === 'number' && Number.isFinite(value) ? fmt(value) : '—';
      const sources = mention.snippets.map(item => `${item.fieldLabel}：「${item.text}」`).join('\n');
      const tip = (mention.variants.length ? `原文写作：${mention.variants.join('、')}\n` : '') + (sources || '（未找到原文片段）') + (mention.key ? '' : '\n有重名资源，无法确定是哪一个');
      return `<span class="skill-ref-chip" title="${esc(tip)}"><span class="skill-ref-name">${esc(mention.label)}</span><b>${esc(valueText)}</b></span>`;
    }).join('');
    const renderRow = (item, kind) => {
      const isBonus = kind === 'bonus';
      const isDeleted = item.deleted === true;
      const isDice = !isBonus && Boolean(item.isDice) && Boolean(DICE_TOOLS.evaluateDiceExpression);
      const appliedRow = isBonus && !isDeleted && active && masterOn && item.enabled ? applied.get(item.key) : null;
      const entry = appliedRow ? skillBonusEntry(derived, appliedRow.path) : null;
      const evaluated = !isDeleted && item.valid
        ? (isDice ? DICE_TOOLS.evaluateDiceExpression(item.formula, catalog, FORMULA, derived.referenceValues) : FORMULA.evaluateLiveFormula(item.formula, catalog, derived.referenceValues))
        : { ok: false, error: item.error || '' };
      const value = isDeleted || isDice ? null : (entry ? num(entry.value) : (evaluated.ok ? evaluated.value : null));
      const diceDisplay = !isDeleted && isDice && evaluated.ok ? (evaluated.display || item.formula) : '';
      const state = isDeleted ? 'deleted' : (item.valid ? item.origin : 'invalid');
      const refs = !isDeleted && evaluated.ok && Array.isArray(evaluated.refs) ? formatEvaluatedRefs(evaluated.refs, catalog, derived) : '';
      const issue = isDeleted ? '' : (entry && entry.issues && entry.issues[0] ? entry.issues[0].message : (evaluated.ok ? '' : evaluated.error));
      const hasResult = isDice ? Boolean(diceDisplay) : value !== null;
      const resultText = isDeleted ? '—' : (isDice ? (diceDisplay || '—') : (value === null ? '—' : (isBonus ? `${item.targetLabel} ${signed(value)}` : `= ${fmt(value)}`)));
      const controls = [];
      if (editable) {
        if (isDeleted) {
          controls.push(`<button type="button" class="btn-link" data-action="reset-skill-effect" data-key="${esc(item.key)}">${esc(uiLabel('UI-SK-RESTORE-AUTO', '恢复自动识别'))}</button>`);
        } else {
          if (isBonus && bonusEditable) controls.push(`<label class="skill-effect-switch"><input type="checkbox" data-skill-effect-enabled="${esc(item.key)}" ${item.enabled ? 'checked' : ''}><span>${esc(copyOr('AT-04', 0, '应用到角色'))}</span></label>`);
          if (item.origin === 'manual') {
            if (isBonus && bonusEditable) controls.push(`<select class="select skill-effect-target" data-skill-effect-target="${esc(item.id)}" aria-label="加成目标">${(SKILL_TOOLS.bonusTargetOptions ? SKILL_TOOLS.bonusTargetOptions() : []).map(option => `<option value="${esc(option.target)}" ${option.target === item.target ? 'selected' : ''}>${esc(option.label)}</option>`).join('')}</select>`);
            controls.push(`<button type="button" class="btn-link" data-action="remove-skill-effect" data-id="${esc(item.id)}">${esc(copyOr('AT-07', 0, '移除'))}</button>`);
          } else {
            controls.push(`<button type="button" class="btn-link" data-action="delete-skill-effect" data-key="${esc(item.key)}">${esc(uiLabel('UI-SK-DELETE-EFFECT', '删除'))}</button>`);
            if (item.origin === 'edited') controls.push(`<button type="button" class="btn-link" data-action="reset-skill-effect" data-key="${esc(item.key)}">${esc(uiLabel('UI-SK-RESTORE-AUTO', '恢复自动识别'))}</button>`);
          }
        }
      }
      const customSnippet = item.origin === 'manual' ? (item.snippet || '') : (item.snippet && item.snippet !== item.autoSnippet ? item.snippet : '');
      const snippetPlaceholder = item.origin === 'manual' ? copyOr('AT-06', 0, '备注这行算式是什么') : '自定义缩略描述（如：直击伤害、击退等级）';
      const snippetValue = customSnippet || item.contextLabel || item.snippet || '';
      const snippetCell = editable && !isDeleted
        ? `<input class="input skill-effect-snippet-input" type="text" maxlength="${item.origin === 'manual' ? 40 : 200}" autocomplete="off" data-skill-effect-snippet="${esc(item.key)}" value="${esc(snippetValue)}" placeholder="${esc(snippetPlaceholder)}" aria-label="${esc(snippetPlaceholder)}">`
        : `<span class="skill-effect-snippet${isDeleted ? ' is-deleted' : ''}">${esc(item.snippet ? '「' + item.snippet + '」' : '')}</span>`;
      const formulaCell = isDeleted ? ''
        : editable
        ? `<input class="input skill-effect-formula" type="text" maxlength="500" autocomplete="off" spellcheck="false" data-skill-effect-formula="${esc(item.key)}" value="${esc(item.formula)}" aria-label="${esc(isBonus ? `${item.targetLabel} 的加成算式` : '算式')}">`
        : `<code class="skill-effect-formula is-readonly">${esc(item.formula)}</code>`;
      return `<div class="skill-effect-row is-${kind}${isBonus && !isDeleted ? (item.enabled ? ' is-on' : ' is-off') : ''}${item.valid || isDeleted ? '' : ' is-invalid'}${isDeleted ? ' is-deleted' : ''}">
        <div class="skill-effect-source"><span class="skill-effect-field">${esc(item.fieldLabel || stateLabels.manual)}</span>${snippetCell}</div>
        ${isDeleted ? '' : `<div class="skill-effect-main">${formulaCell}<span class="skill-effect-result ${hasResult ? '' : 'is-empty'}">${esc(resultText)}</span></div>`}
        <div class="skill-effect-meta">
          <span class="skill-effect-state state-${esc(state)}">${esc(stateLabels[state] || state)}</span>
          ${!isDeleted && isBonus && item.reasons.length ? `<span class="skill-effect-reason">${esc(copyOr('AT-03', 0, '未自动生效：'))}${esc(item.reasons.join('、'))}</span>` : ''}
          ${refs ? `<span class="skill-effect-refs">${esc(refs)}</span>` : ''}
          ${issue ? `<span class="skill-effect-issue">${esc(issue)}</span>` : ''}
          ${controls.join('')}
        </div>
      </div>`;
    };
    const notes = [];
    const pushNote = text => { if (text) notes.push(text); };
    if (bonusEditable && bonusRows.length && !active) pushNote(copyOr('AT-09', 0, '这项技能当前没有生效（未装配或非本职），属性加成不会应用。'));
    if (bonusEditable && bonusRows.length && !masterOn) pushNote(copyOr('AT-10', 0, '已关闭这项技能的属性加成；记录保留，重新打开后恢复。'));
    const orphanHtml = orphans.length
      ? `<div class="skill-effects-orphans">${icon('info')}<span>${esc(copyOr('AT-05', 0, '有 {数量} 条已保存的算式修改在原文中找不到对应片段。', { 数量: orphans.length }))}</span><button type="button" class="btn-link" data-action="clear-skill-effect-orphans">${esc(copyOr('AT-05', 1, '清除这些修改'))}</button></div>` : '';
    const actions = editable ? `<div class="skill-effects-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-action="add-skill-calc">${icon('plus')}${esc(uiLabel('UI-SK-ADD-CALC', '添加算式'))}</button>
        ${bonusEditable ? `<button type="button" class="btn btn-ghost btn-sm" data-action="add-skill-bonus">${icon('plus')}${esc(uiLabel('UI-SK-ADD-BONUS', '添加属性加成'))}</button>` : ''}
        ${bonusEditable && bonusRows.length ? `<label class="skill-effect-switch is-master">${helpDetails('BN-01', { className: 'ui-help-inline', title: '查看属性加成说明' })}<input type="checkbox" data-skill-bonus-master="true" ${masterOn ? 'checked' : ''}><span>${esc(uiLabel('UI-SK-AUTO-APPLY-BONUS', '自动应用属性加成'))}</span></label>` : ''}
      </div>` : '';
    const bonusHtml = bonusRows.map(item => renderRow(item, 'bonus')).join('');
    const calcHtml = calcRows.map(item => renderRow(item, 'calc')).join('');
    return `<section class="skill-effects-panel ${editable ? '' : 'is-readonly'}" id="skillEffectsPanel" aria-label="属性与算式">
      <div class="skill-effects-head"><div><p class="panel-kicker">VALUES &amp; FORMULAS · 属性与算式</p><h3>${icon('spark')}${esc(uiLabel('UI-SK-EFFECTS-TITLE', '本技能提到的数值'))}${helpDetails('AT-01', { className: 'ui-help-inline', title: '查看属性与算式说明' })}</h3></div></div>
      ${chips ? `<div class="skill-ref-chips">${chips}</div>` : ''}
      ${notes.length ? `<div class="skill-effects-notes">${notes.map(text => `<p>${esc(text)}</p>`).join('')}</div>` : ''}
      ${bonusHtml ? `<div class="skill-effect-group"><h4>${esc(copyOr('AT-13', 0, '属性加成'))}</h4>${bonusHtml}</div>` : ''}
      ${calcHtml ? `<div class="skill-effect-group"><h4>${esc(copyOr('AT-13', 1, '算式'))}</h4>${calcHtml}</div>` : ''}
      ${orphanHtml}
      ${actions}
    </section>`;
  }

  /** One line in the class-core panel: what the skills currently add and which rows are broken. */
  function renderSkillBonusSummary(c) {
    if (!SKILL_TOOLS.collectSkillBonuses) return '';
    const rows = collectSkillBonusesFor(c).rows;
    if (!rows.length) return '';
    const derived = computeCharacter(c);
    const parts = rows.map(row => {
      const entry = skillBonusEntry(derived, row.path);
      return { row, value: entry ? num(entry.value) : 0, issue: entry && entry.issues && entry.issues[0] ? entry.issues[0].message : '' };
    });
    const problems = parts.filter(part => part.issue);
    const line = `<span>${icon('spark')}${esc(copyOr('BN-05', 0, '技能属性加成：'))}${esc(parts.map(part => `${part.row.targetLabel} ${signed(part.value)}（${part.row.skillName}）`).join('、'))}</span>`;
    const warn = problems.map(part => `<p>${esc(copyOr('BN-06', 0, '技能加成「{技能名}」的算式有误：{原因}；这一行暂按 0 计。', { 技能名: part.row.skillName, 原因: part.issue }))}</p>`).join('');
    return `<div class="smp-subline skill-bonus-summary" id="skillBonusSummary">${line}${warn ? `<div class="smp-warning" role="alert">${icon('info')}<div>${warn}</div></div>` : ''}</div>`;
  }

  // ------------------------------------------------------------------------
  // Paste & parse one skill original (create a skill or refill an existing one)
  // ------------------------------------------------------------------------
  function professionLabel(code) {
    const def = getSkillProfession(code);
    return def ? `${def.name} · ${def.skillType}` : '';
  }

  function renderSkillDraftFields(draft, def) {
    const meta = [];
    const others = [];
    const placeholders = skillCopyPlaceholders(def);
    const placeholderFor = field => Object.prototype.hasOwnProperty.call(placeholders, field.label || field.key) ? placeholders[field.label || field.key] : (field.placeholder || '');
    def.fields.forEach((field, fieldIndex) => {
      const value = String((draft.fields && draft.fields[field.key]) ?? '');
      const id = `skillDraftField_${fieldIndex}`;
      if (field.role === 'meta' || field.role === 'badge') {
        meta.push(`<div class="skill-structured-field skill-field-${field.role}"><label for="${id}">${esc(field.label || field.key)}</label><input id="${id}" class="input" type="text" data-skill-draft-col="${esc(field.key)}" value="${esc(value)}" placeholder="${esc(placeholderFor(field))}" autocomplete="off"></div>`);
        return;
      }
      if (field.role === 'tags') {
        others.push(`<div class="field skill-tags-field skill-structured-field skill-field-tags"><label class="field-label" for="${id}">${esc(field.label || field.key)} <span class="muted" style="font-weight:500">${esc(uiCopy('FL-01'))}</span></label><input id="${id}" class="input" type="text" data-skill-draft-col="${esc(field.key)}" value="${esc(value)}" placeholder="${esc(placeholderFor(field))}" autocomplete="off"></div>`);
        return;
      }
      const hint = skillFieldHint(field.role);
      others.push(`<div class="field skill-structured-field skill-field-${field.role}"><div class="skill-field-head"><label for="${id}">${esc(field.label || field.key)}</label>${hint ? `<span>${esc(hint)}</span>` : ''}</div><textarea id="${id}" class="textarea textarea-auto skill-field-${field.role}-input" data-skill-draft-col="${esc(field.key)}" placeholder="${esc(placeholderFor(field))}">${esc(value)}</textarea></div>`);
    });
    return `<div class="skill-fields skill-structured-fields skill-draft-fields">
      <div class="field skill-tags-field skill-structured-field"><label class="field-label" for="skillDraftName">技能名称</label><input id="skillDraftName" class="input" type="text" data-skill-draft-name="true" value="${esc(draft.name || '')}" autocomplete="off" maxlength="100"></div>
      ${meta.length ? `<div class="skill-meta-grid">${meta.join('')}</div>` : ''}
      ${others.join('')}
    </div>`;
  }

  function draftEffectsRow(state) {
    const draft = state && state.draft;
    if (!draft) return null;
    return { kind: 'draft', id: 'draft', skill: { name: draft.name, professionCode: draft.professionCode, fields: draft.fields } };
  }

  function renderSkillParseDialog() {
    const dialog = $('#skillDialog');
    const state = ui.skillParse;
    if (!dialog) return;
    if (!state) { dialog.innerHTML = ''; return; }
    const apply = state.mode === 'apply';
    const draft = state.draft;
    const def = draft ? getSkillProfession(draft.professionCode) : null;
    const warnings = Array.isArray(state.warnings) ? state.warnings : [];
    const options = SKILL_PROFESSIONS.map(profession => `<option value="${esc(profession.code)}" ${state.codeChoice === profession.code ? 'selected' : ''}>${esc(profession.name)} · ${esc(profession.skillType)}</option>`).join('');
    const detected = state.detected;
    const detectLine = !detected ? '' : detected.code
      ? (detected.confident
        ? copyOr('SP-03', 0, '已识别为{职业}。', { 职业: professionLabel(detected.code) })
        : copyOr('SP-03', 1, '可能是{职业}，请确认；不对可在下拉里改选后重新解析。', { 职业: professionLabel(detected.code) }))
      : copyOr('SP-03', 2, '没能从标签认出职业，请先在下拉里选择。');
    const preview = draft && def ? `<section class="skill-parse-preview marker-parse-preview">
        <div class="marker-preview-head"><div><p class="panel-kicker">PARSED PREVIEW · 解析预览</p><h3>${icon('scroll')}可编辑的${esc(def.name)}${esc(def.skillType)}栏目</h3></div><span class="chip chip-teal">${esc(professionLabel(def.code))}</span></div>
        ${warnings.length ? `<div class="marker-parse-warnings" role="status">${icon('info')}<div>${warnings.map(text => `<p>${esc(text)}</p>`).join('')}</div></div>` : `<div class="marker-parse-ok">${icon('check')}<span>${esc(copyOr('SP-04', 0, '已识别全部栏目，请核对。'))}</span></div>`}
        ${renderSkillDraftFields(draft, def)}
        ${renderSkillEffectsPanel(draftEffectsRow(state))}
      </section>` : '';
    dialog.innerHTML = `<div class="modal-card skill-parse-card">
      <div class="modal-head"><div><p class="eyebrow">PASTE &amp; PARSE · 技能原文解析</p><h2>${apply ? esc(uiLabel('UI-SK-PARSE-TITLE-APPLY', '粘贴原文，重新解析这项技能')) : esc(uiLabel('UI-SK-PARSE-TITLE-CREATE', '粘贴技能原文，解析成技能栏目'))}</h2><p>${esc(copyOr('SP-01', 0, '粘贴一条完整的技能原文，按所选职业的栏目自动拆分；解析后可逐栏修改。'))}</p></div><button type="button" class="icon-btn" data-action="close-skill-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body skill-parse-body">
        <div class="field"><label for="skillParseText">技能原文</label><textarea id="skillParseText" class="textarea skill-raw-input" spellcheck="false" placeholder="例：【火球术】&#10;传承、元素、信仰&#10;施法时间：1动作&#10;施法距离：100米&#10;其他条件：无&#10;释放难度：22&#10;持续时间：立即&#10;从你手中或法器顶部凝聚一道火光……">${esc(state.text || '')}</textarea><p class="field-hint">${esc(copyOr('SP-01', 1, '只在本机解析，不联网；一次粘贴一条技能。不认识的标签不会丢，会留在正文里。'))}</p></div>
        <div class="skill-parse-controls">
          <label for="skillParseProfession">按哪个职业的栏目解析</label>
          <select id="skillParseProfession" class="select"><option value="" ${state.codeChoice ? '' : 'selected'}>自动识别</option>${options}</select>
          <button type="button" class="btn btn-primary btn-sm" data-action="parse-skill-raw">${icon('spark')}${draft ? esc(uiLabel('UI-SK-REPARSE-BTN', '重新解析原文')) : esc(uiLabel('UI-SK-PARSE-BTN', '解析原文并预览'))}</button>
          ${detectLine ? `<span class="skill-parse-detect">${esc(detectLine)}</span>` : ''}
        </div>
        ${preview}
      </div>
      <div class="modal-foot"><span class="skill-foot-note">${icon('info')}${esc(apply ? copyOr('SP-05', 1, '确认后会覆盖名称与栏目；个人备注、收藏、装配状态和已保存的算式修改保持不变。') : copyOr('SP-05', 0, '确认后创建一项新技能；自动装配规则与平时添加技能相同。'))}</span><div class="marker-dialog-foot-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="close-skill-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button><button type="button" class="btn btn-primary btn-sm" data-action="confirm-skill-parse" ${draft ? '' : 'disabled'}>${icon('check')}${apply ? esc(uiLabel('UI-SK-CONFIRM-OVERWRITE', '覆盖名称与栏目')) : esc(uiLabel('UI-SK-CONFIRM-CREATE', '确认创建技能'))}</button></div></div>
    </div>`;
    requestAnimationFrame(() => autoGrowAll(dialog));
  }

  function openSkillParseDialog({ mode = 'create', skillId = null, code = '' } = {}) {
    ui.skillParse = { mode, skillId, codeChoice: code, text: '', draft: null, warnings: [], detected: null };
    renderSkillParseDialog();
    const dialog = $('#skillDialog');
    if (dialog && !dialog.open) dialog.showModal();
    requestAnimationFrame(() => $('#skillParseText')?.focus());
  }

  function parseSkillRaw() {
    const state = ui.skillParse;
    if (!state) return;
    const textarea = $('#skillParseText');
    const source = textarea ? textarea.value : (state.text || '');
    state.text = source;
    if (!source.trim()) {
      state.draft = null; state.warnings = []; state.detected = null;
      renderSkillParseDialog();
      toast('请先粘贴技能原文，再点解析。', 'error', 3600);
      return;
    }
    if (!SKILL_TOOLS.parseSkillText) { toast('技能原文解析模块没有加载。', 'error', 3600); return; }
    let code = state.codeChoice;
    if (!code) {
      const detected = SKILL_TOOLS.detectProfession(source);
      state.detected = detected;
      code = detected.code;
      if (!code) {
        state.draft = null; state.warnings = [];
        renderSkillParseDialog();
        toast('没能从标签认出职业，请先在下拉里选择。', 'error', 4200);
        $('#skillParseProfession')?.focus();
        return;
      }
    } else state.detected = null;
    const parsed = SKILL_TOOLS.parseSkillText(source, code, SKILL_PROFESSIONS);
    state.draft = { professionCode: code, name: parsed.name, fields: { ...parsed.fields } };
    state.warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
    renderSkillParseDialog();
    const nameInput = $('#skillDraftName');
    if (nameInput && !nameInput.value.trim()) requestAnimationFrame(() => nameInput.focus());
    toast(state.warnings.length ? `已解析并生成预览，有 ${state.warnings.length} 条提示；可直接在预览里修改。` : '原文解析完成，已生成可编辑的栏目；请核对后确认。', 'success', 3200);
  }

  function confirmSkillParse() {
    const state = ui.skillParse;
    if (!state || !state.draft) return;
    const draft = state.draft;
    const def = getSkillProfession(draft.professionCode);
    if (!def) return;
    const name = String(draft.name || '').trim();
    if (!name) { toast('请填写技能名称后再确认。', 'error', 3600); $('#skillDraftName')?.focus(); return; }
    const fields = {};
    def.fields.forEach(field => { fields[field.key] = String((draft.fields && draft.fields[field.key]) ?? ''); });
    const dialog = $('#skillDialog');
    if (state.mode === 'apply') {
      const skill = current.skills.find(s => s.id === state.skillId);
      ui.skillParse = null;
      if (dialog && dialog.open) dialog.close('saved');
      if (!skill) {
        renderRoute({ keepScroll: true });
        return;
      }
      skill.name = name;
      skill.fields = fields;
      ui.skillsTab = 'list';
      if (ui.mobilePane) ui.mobilePane.skills = 'detail';
      markChanged();
      const orphansAfter = resolveSkillEffectsFor(skill).orphans.length;
      renderRoute({ keepScroll: true });
      toast(`已按原文覆盖「${name}」的名称与栏目${orphansAfter ? `；有 ${orphansAfter} 条已保存的算式修改找不到对应片段，可在「属性与算式」里清除` : ''}。`, 'success', 4600);
      return;
    }
    ui.skillParse = null;
    if (dialog && dialog.open) dialog.close('saved');
    createSkillOfProfession(draft.professionCode, { name, fields });
  }

  let draftEffectsTimer = null;
  function scheduleDraftEffectsRefresh() {
    if (draftEffectsTimer) clearTimeout(draftEffectsTimer);
    draftEffectsTimer = setTimeout(() => {
      draftEffectsTimer = null;
      const state = ui.skillParse;
      const panel = $('#skillDialog #skillEffectsPanel');
      if (!state || !panel) return;
      panel.outerHTML = renderSkillEffectsPanel(draftEffectsRow(state));
    }, 320);
  }

  // Skill search workbench
  // ------------------------------------------------------------------------

  /** One searchable skill library: every character.skills entry, with sparse grantedBy ownership resolved. */
  function getUnifiedSpellRows(c = current) {
    const bonusBySkill = new Map();
    collectSkillBonusesFor(c).rows.forEach(row => {
      const list = bonusBySkill.get(row.skillId) || [];
      list.push(row);
      bonusBySkill.set(row.skillId, list);
    });
    return c.skills.map((skill, index) => {
      const owner = grantedSkillOwner(c, skill);
      return {
        kind: 'skill',
        id: skill.id,
        skill,
        owner,
        isGrant: Boolean(owner),
        path: `skills.${index}`,
        order: index,
        active: owner ? (owner.ownerActive && skill.equipped !== false) : Boolean(skillEquipState(c, skill).active),
        ownerActive: owner ? owner.ownerActive : true,
        favorite: skill.favorite === true,
        tags: skillTags(skill),
        bonusRows: bonusBySkill.get(skill.id) || [],
        haystack: [skillSearchText(skill), owner ? owner.ownerName : ''].join('\n').toLowerCase(),
      };
    });
  }

  function allTagCounts(c = current) {
    const map = new Map();
    getUnifiedSpellRows(c).forEach(row => row.tags.forEach(tag => map.set(tag, (map.get(tag) || 0) + 1)));
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN'));
  }

  /** 排序层级：已装载且置顶的标志物法术 > 普通已装配技能 > 未置顶标志物 > 备选技能 > 未装载不可用。 */
  function skillSortTier(row) {
    if (!row) return 4;
    if (row.owner) {
      if (!row.owner.ownerActive) return 4;
      return row.skill.equipped !== false ? 0 : 2;
    }
    return row.active ? 1 : 3;
  }

  function getVisibleSkills() {
    const terms = searchTerms(ui.skillQuery);
    const filter = ui.skillFilter || 'all';
    const visible = getUnifiedSpellRows().filter(row => {
      if (filter === 'favorite') { if (!row.favorite) return false; }
      else if (filter.startsWith('tag:')) { if (!row.tags.includes(filter.slice(4))) return false; }
      if (!terms.length) return true;
      return terms.every(term => row.haystack.includes(term));
    });
    visible.sort((a, b) => skillSortTier(a) - skillSortTier(b)
      || Number(b.favorite) - Number(a.favorite) || a.order - b.order);
    return visible;
  }

  function getSelectedSkill() {
    return current.skills.find(s => s.id === ui.selectedSkillId) || null;
  }

  function getSelectedRow() {
    return getUnifiedSpellRows().find(row => row.id === ui.selectedSkillId) || null;
  }

  function ensureSkillSelection(preferVisible = true) {
    const exists = getUnifiedSpellRows().some(row => row.id === ui.selectedSkillId);
    if (exists && !preferVisible) return;
    const visible = getVisibleSkills();
    if (!exists) {
      ui.selectedSkillId = visible.length ? visible[0].id : null;
    } else if (preferVisible && !visible.some(v => v.id === ui.selectedSkillId)) {
      ui.selectedSkillId = visible.length ? visible[0].id : null;
    }
  }

  function highlight(text, terms) {
    const raw = String(text ?? '');
    if (!terms || !terms.length) return esc(raw);
    const re = new RegExp('(' + terms.map(escapeRegExp).join('|') + ')', 'gi');
    return raw.split(re).map((part, index) => index % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part)).join('');
  }

  function makeSnippet(text, terms, radius = 52) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const lower = clean.toLowerCase();
    let index = -1;
    for (const term of terms) {
      const found = lower.indexOf(term);
      if (found >= 0 && (index < 0 || found < index)) index = found;
    }
    if (index < 0) index = 0;
    const width = radius * 2 + 28;
    let start = Math.max(0, index - radius);
    let end = Math.min(clean.length, start + width);
    start = Math.max(0, end - width);
    return (start > 0 ? '…' : '') + clean.slice(start, end) + (end < clean.length ? '…' : '');
  }

  function renderSkillFilters() {
    const rows = getUnifiedSpellRows();
    const total = rows.length;
    const fav = rows.filter(row => row.favorite).length;
    const filter = ui.skillFilter || 'all';
    const tags = allTagCounts();
    const items = [
      `<button type="button" class="filter-chip ${filter === 'all' ? 'active' : ''}" data-action="set-skill-filter" data-filter="all">${esc(uiLabel('UI-SK-FILTER-ALL', '全部'))} <span class="filter-count">${total}</span></button>`,
      `<button type="button" class="filter-chip fav-chip ${filter === 'favorite' ? 'active' : ''}" data-action="set-skill-filter" data-filter="favorite">${icon('star')}${esc(uiLabel('UI-SK-FILTER-FAV', '收藏'))} <span class="filter-count">${fav}</span></button>`,
      ...tags.map(([tag, count]) => `<button type="button" class="filter-chip ${filter === 'tag:' + tag ? 'active' : ''}" data-action="set-skill-filter" data-filter="tag:${esc(tag)}">${esc(tag)} <span class="filter-count">${count}</span></button>`),
    ];
    return items.join('');
  }

  function renderSkillListHTML(visible) {
    if (!getUnifiedSpellRows().length) {
      return '';
    }
    if (!visible.length) {
      return `<div class="skill-empty-list"><strong>${esc(uiCopy('PG-06'))}</strong><div><button type="button" class="btn btn-soft btn-sm" data-action="reset-skill-search">${esc(uiLabel('UI-SK-CLEAR-FILTER', '清除搜索与筛选'))}</button></div></div>`;
    }
    const terms = searchTerms(ui.skillQuery);
    const tierLabels = { 0: '标志物法术', 1: '已装配', 2: '未置顶标志物', 3: '备选 / 未装配', 4: '未装载（不可用）' };
    const tierCounts = new Map();
    visible.forEach(row => { const tier = skillSortTier(row); tierCounts.set(tier, (tierCounts.get(tier) || 0) + 1); });
    const showGroups = !terms.length && (ui.skillFilter || 'all') === 'all' && tierCounts.size >= 2;
    let lastTier = null;
    return visible.map(row => {
      const skill = row.skill;
      const owner = row.owner;
      const isGrant = Boolean(owner);
      const def = getSkillProfession(skill.professionCode);
      const name = String(skill.name || '').trim() || (isGrant ? '未命名标志物法术' : '未命名技能');
      const tags = row.tags.slice(0, 3);
      const preview = skillPreviewText(skill).trim();
      const originNote = owner ? `${uiCopy('DT-01', 0, { 来源名: owner.ownerName })}${owner.ownerActive ? '' : ' · 所属标志物未装载'}` : '';
      const brief = preview || String(skill.notes || '').trim() || (tags.length ? '特征：' + tags.join('、') : '尚未填写效果与备注');
      const rawSnippet = preview || String(skill.notes || '').trim() || (tags.length ? '特征：' + tags.join('、') : '尚未填写效果与备注');
      const snippet = makeSnippet(rawSnippet, terms, 32);
      const state = skillEquipState(current, skill);
      let side = '';
      if (owner && !owner.ownerActive) {
        side = `<div class="skill-list-item-side"><span class="skill-state-tag state-unloaded" title="${esc(copyLine('DT-02', 0))}">未装载</span></div>`;
      } else if (owner) {
        side = `<div class="skill-list-item-side"><button type="button" class="skill-equip-toggle grant ${row.active ? 'on' : ''}" data-action="toggle-grant-equipped" data-id="${esc(row.id)}" aria-pressed="${row.active}" title="${esc(row.active ? copyLine('DT-02', 1) : copyLine('DT-02', 2))}">${row.active ? icon('check') + esc(uiLabel('UI-SK-PINNED', '已置顶')) : esc(uiLabel('UI-SK-PIN', '置顶'))}</button></div>`;
      } else if (state.toggle) {
        side = `<div class="skill-list-item-side"><button type="button" class="skill-equip-toggle ${state.active ? 'on' : ''}" data-action="toggle-skill-equipped" data-id="${esc(skill.id)}" aria-pressed="${state.active}" title="${esc(uiCopy('DT-03', state.active ? 0 : 1))}">${state.active ? icon('check') + esc(uiLabel('UI-SK-EQUIPPED', '已装配')) : esc(uiLabel('UI-SK-EQUIP', '装配'))}</button></div>`;
      } else if (state.label && (state.key === 'nonclass' || state.key === 'exclusive' || state.key === 'legacy')) {
        side = `<div class="skill-list-item-side"><span class="skill-state-tag state-${state.key}">${esc(state.label)}</span></div>`;
      }
      const standby = owner ? !owner.ownerActive : (state.toggle && !state.active);
      const tier = skillSortTier(row);
      const sep = showGroups && tier !== lastTier
        ? `<div class="skill-group-sep"><span>${esc(tierLabels[tier] || '')}</span><em>${tierCounts.get(tier) || 0}</em></div>`
        : '';
      lastTier = tier;
      const subHtml = terms.length
        ? `<span class="skill-item-brief">${highlight(snippet, terms)}</span>`
        : `${tags.map(tag => `<span class="skill-item-tag">${esc(tag)}</span>`).join('')}<span class="skill-item-brief">${esc(brief)}</span>`;
      return `${sep}<div class="skill-list-item ${row.id === ui.selectedSkillId ? 'active' : ''} ${standby ? 'is-standby' : ''} ${isGrant ? 'is-granted ' + (owner.ownerActive ? 'grant-available' : 'grant-unloaded') : ''} ${side ? 'has-side' : ''}">
        <button type="button" class="skill-list-item-main" data-action="select-skill" data-id="${esc(row.id)}" aria-pressed="${row.id === ui.selectedSkillId}"${originNote ? ` title="${esc(originNote)}"` : ''}>
          <div class="skill-item-head"><span class="skill-item-name ${!String(skill.name || '').trim() ? 'untitled' : ''}" title="${esc(name)}">${highlight(name, terms)}</span>${def && !isGrant ? `<span class="skill-item-type">${esc(def.skillType)}</span>` : ''}${isGrant ? `<span class="skill-item-granted" title="${esc(uiCopy('DT-04'))}">${icon('bookmark')}${owner.kind === 'base' ? '底板' : owner.kind === 'core' ? '核心' : '标志物'}</span>` : ''}${row.bonusRows && row.bonusRows.length ? `<span class="skill-item-bonus" title="${esc('属性加成：' + row.bonusRows.map(item => item.targetLabel).join('、'))}">${icon('spark')}加成</span>` : ''}${skill.favorite ? `<span class="skill-item-star" title="已收藏">${icon('star')}</span>` : ''}</div>
          <div class="skill-item-sub">${subHtml}</div>
        </button>
        ${side}
      </div>`;
    }).join('');
  }

  function skillCopyPlaceholders(def) {
    const index = { wuzhe: 0, keji: 1, qiyue: 2, mofa: 3, yineng: 4, miqi: 5 }[def && def.code];
    if (index === undefined) return {};
    const map = {};
    uiCopy('SC-02', index).split('\n').forEach(line => {
      const at = line.indexOf('＝');
      if (at > 0) map[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    });
    return map;
  }

  function skillFieldHint(role) {
    if (role === 'description') return copyLine('FL-02', 0);
    if (role === 'effect') return copyLine('FL-02', 1);
    if (role === 'notes') return copyLine('FL-02', 2);
    return '';
  }

  function renderStructuredSkillFields(skill, index, def, options = {}) {
    const tags = [];
    const meta = [];
    const body = [];
    const basePath = options.basePath || `skills.${index}`;
    const idPrefix = options.idPrefix || `skillField_${index}`;
    const placeholders = skillCopyPlaceholders(def);
    const placeholderFor = field => Object.prototype.hasOwnProperty.call(placeholders, field.label || field.key) ? placeholders[field.label || field.key] : (field.placeholder || '');
    def.fields.forEach((field, fieldIndex) => {
      const value = String((skill.fields && skill.fields[field.key]) ?? '');
      const bind = `${basePath}.fields.${field.key}`;
      const id = `${idPrefix}_${fieldIndex}`;
      if (field.role === 'tags') {
        tags.push(`<div class="field skill-tags-field skill-structured-field skill-field-tags"><label class="field-label" for="${id}">${esc(field.label || field.key)} <span class="muted" style="font-weight:500">${esc(uiCopy('FL-01'))}</span></label><input id="${id}" class="input" type="text" data-bind="${esc(bind)}" value="${esc(value)}" placeholder="${esc(placeholderFor(field))}" autocomplete="off"></div>`);
        return;
      }
      if (field.role === 'meta' || field.role === 'badge') {
        meta.push(`<div class="skill-structured-field skill-field-${field.role}"><label for="${id}">${esc(field.label || field.key)}</label><input id="${id}" class="input" type="text" data-bind="${esc(bind)}" value="${esc(value)}" placeholder="${esc(placeholderFor(field))}" autocomplete="off"></div>`);
        return;
      }
      const hint = skillFieldHint(field.role);
      body.push(`<div class="field skill-structured-field skill-field-${field.role}"><div class="skill-field-head"><label for="${id}">${esc(field.label || field.key)}</label>${hint ? `<span>${esc(hint)}</span>` : ''}</div><textarea id="${id}" class="textarea textarea-auto skill-field-${field.role}-input" data-bind="${esc(bind)}" placeholder="${esc(placeholderFor(field))}">${esc(value)}</textarea></div>`);
    });
    const parts = [];
    if (tags.length) parts.push(...tags);
    if (meta.length) parts.push(`<div class="skill-meta-grid">${meta.join('')}</div>`);
    parts.push(...body);
    return parts.join('');
  }

  function resetSkillDetailViewState() {
    ui.skillEditMode = false;
    ui.skillFormulaEditorOpen = false;
    ui.skillShowMutedLinkages = false;
    ui.lastDiceRoll = null;
  }

  function renderSkillEditBanner() {
    return `<div class="skill-edit-banner" role="status">${icon('edit')}<div><strong>编辑模式</strong><span>可修改名称、栏目与联动目标；修改会即时保存。</span></div><button type="button" class="btn btn-primary btn-sm" data-action="toggle-skill-edit">${icon('check')}完成编辑</button></div>`;
  }

  function collectSkillLinkagesForRow(row, derived, catalog) {
    const empty = { specific: [], global: [], grant: [], activeCount: 0, mutedCount: 0 };
    if (!row || !LINKAGE_TOOLS.collectSkillLinkages) return empty;
    const skill = row.skill || {};
    try {
      return LINKAGE_TOOLS.collectSkillLinkages(current, skill, {
        autoFeatureGroups: getAutoFeatureGroups(current),
        magicTools: MAGIC_TOOLS,
        diceTools: DICE_TOOLS,
        formulaTools: FORMULA,
        catalog,
        values: derived.referenceValues,
        linkageSummaries: current.linkageSummaries || null,
        mutedIds: Array.isArray(skill.mutedLinkages) ? skill.mutedLinkages : [],
      }) || empty;
    } catch (error) {
      return empty;
    }
  }

  function renderPlayRollResultHtml(rollKey) {
    const roll = ui.lastDiceRoll;
    if (!roll || roll.key !== rollKey) return '';
    const breakdown = (Array.isArray(roll.breakdown) ? roll.breakdown : []).map(part => {
      const samples = Array.isArray(part.sampleRolls) ? part.sampleRolls : [];
      const sampleText = samples.length ? samples.join('、') : '—';
      const omitted = part.count > samples.length ? ` 等 ${part.count} 个` : '';
      return `<span class="play-roll-die">${esc(part.label || (part.count + 'd' + part.sides))}：${esc(sampleText)}${esc(omitted)} = ${part.sign < 0 ? '−' : '+'}${esc(fmt(Math.abs(num(part.sum))))}</span>`;
    }).join('');
    return `<div class="play-roll-result" data-roll-result="${esc(rollKey)}">
      <strong class="play-roll-total">${esc(fmt(num(roll.total)))}</strong>
      <span class="play-roll-breakdown">${breakdown || '<span class="play-roll-die">固定数值，无骰面</span>'}</span>
      <button type="button" class="btn btn-soft btn-sm" data-action="roll-skill-dice" data-roll-key="${esc(roll.key)}" data-roll-expr="${esc(roll.expr)}" data-roll-label="${esc(roll.label || '')}">重掷</button>
      <button type="button" class="btn btn-ghost btn-sm" data-action="copy-roll-result">复制结果</button>
    </div>`;
  }

  function renderAnnotatedEffectText(text, fieldKey, calcRows, derived, catalog, searchTermsList, offsetShift = 0) {
    const raw = String(text ?? '');
    if (!raw) return '';
    const shift = Number.isFinite(Number(offsetShift)) ? Math.max(0, Math.floor(Number(offsetShift))) : 0;
    const ranges = (Array.isArray(calcRows) ? calcRows : []).filter(item => {
      if (!item || item.deleted || item.fieldKey !== fieldKey) return false;
      const start = Number(item.start) - shift;
      const end = Number(item.end) - shift;
      return Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start && end <= raw.length;
    }).map(item => ({ item, start: Math.floor(Number(item.start) - shift), end: Math.floor(Number(item.end) - shift) })).sort((left, right) => left.start - right.start);
    if (!ranges.length) return highlight(raw, searchTermsList);
    let out = '';
    let cursor = 0;
    ranges.forEach(range => {
      if (range.start < cursor) return;
      out += highlight(raw.slice(cursor, range.start), searchTermsList);
      const item = range.item;
      let valueText = item.formula;
      if (item.isDice && DICE_TOOLS.evaluateDiceExpression) {
        const evaluated = DICE_TOOLS.evaluateDiceExpression(item.formula, catalog, FORMULA, derived.referenceValues);
        if (evaluated && evaluated.ok) valueText = evaluated.display || item.formula;
      } else if (FORMULA.evaluateLiveFormula) {
        const evaluated = FORMULA.evaluateLiveFormula(item.formula, catalog, derived.referenceValues);
        if (evaluated && evaluated.ok) valueText = fmt(evaluated.value);
      }
      const original = raw.slice(range.start, range.end);
      const tip = `${item.contextLabel || item.fieldLabel || '算式'}：${item.formula}`;
      out += `<span class="play-inline-expr" title="${esc(tip)}">${esc(original)} <b class="play-inline-val">→ ${esc(valueText)}</b></span>`;
      cursor = range.end;
    });
    out += highlight(raw.slice(cursor), searchTermsList);
    return out;
  }

  function renderSkillPlayCalcRow(item, derived, catalog) {
    if (!item || item.deleted) return '';
    const hasCustomLabel = item.origin === 'manual' || (item.snippet && item.snippet !== item.autoSnippet);
    const label = (hasCustomLabel ? item.snippet : (item.contextLabel || item.snippet || item.fieldLabel || '算式')) || '算式';
    const original = item.autoFormula || item.autoSnippet || item.fieldLabel || item.formula;
    if (item.isDice) {
      if (!DICE_TOOLS.evaluateDiceExpression) return '';
      const evaluated = DICE_TOOLS.evaluateDiceExpression(item.formula, catalog, FORMULA, derived.referenceValues);
      if (!evaluated || !evaluated.ok) {
        return `<div class="play-calc-row is-invalid"><div class="play-calc-head"><span class="play-calc-label">${esc(label)}</span><code class="play-calc-formula">${esc(original)}</code></div><div class="play-calc-result-wrap"><span class="play-calc-error">${esc((evaluated && evaluated.error) || '无法计算')}</span></div></div>`;
      }
      const display = evaluated.display || item.formula;
      const command = evaluated.command || `.r ${String(display).replace(/\s+/g, '')}`;
      const notes = Array.isArray(evaluated.roundedNote) ? evaluated.roundedNote : (Array.isArray(evaluated.rawNotes) ? evaluated.rawNotes : []);
      const titleParts = [];
      if (notes.length) titleParts.push(notes.join('；'));
      if (Number.isFinite(evaluated.expected)) titleParts.push(`期望约 ${fmt(evaluated.expected)} · 范围 ${fmt(evaluated.min)}~${fmt(evaluated.max)}`);
      const rollKey = `calc:${item.key}`;
      return `<div class="play-calc-row is-dice" data-calc-key="${esc(rollKey)}">
        <div class="play-calc-head">
          <span class="play-calc-label">${esc(label)}</span>
          <code class="play-calc-formula">${esc(original)}</code>
        </div>
        <div class="play-calc-result-wrap">
          <strong class="play-calc-result" title="${esc(titleParts.join(' · '))}">${esc(display)}</strong>
          <div class="play-calc-actions">
            <button type="button" class="btn btn-soft btn-sm" data-action="copy-dice-command" data-command="${esc(command)}">复制 .r</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="roll-skill-dice" data-roll-key="${esc(rollKey)}" data-roll-expr="${esc(item.formula)}" data-roll-label="${esc(label)}">掷骰</button>
          </div>
        </div>
        ${renderPlayRollResultHtml(rollKey)}
      </div>`;
    }
    const evaluated = FORMULA.evaluateLiveFormula(item.formula, catalog, derived.referenceValues);
    const refs = evaluated && evaluated.ok ? (evaluated.refs || []).map(ref => `${ref.name} ${fmt(ref.value)}`).join(' · ') : '';
    return `<div class="play-calc-row is-formula" data-calc-key="calc:${esc(item.key)}">
      <div class="play-calc-head">
        <span class="play-calc-label">${esc(label)}</span>
        <code class="play-calc-formula">${esc(original)}</code>
      </div>
      <div class="play-calc-result-wrap">
        <strong class="play-calc-result">${evaluated && evaluated.ok ? `= ${esc(fmt(evaluated.value))}` : '—'}</strong>
        ${refs ? `<span class="play-calc-refs">${esc(refs)}</span>` : ''}
      </div>
      ${evaluated && !evaluated.ok ? `<span class="play-calc-error">${esc(evaluated.error || '无法计算')}</span>` : ''}
    </div>`;
  }

  function renderLinkageExpressionHtml(item, expression, index, derived, catalog) {
    if (!expression) return '';
    const rawFormula = String(expression.formula || String(expression.command || '').replace(/^\.r\s*/i, '')).trim();
    if (!rawFormula) return '';
    const evaluated = DICE_TOOLS.evaluateDiceExpression
      ? DICE_TOOLS.evaluateDiceExpression(rawFormula, catalog, FORMULA, derived.referenceValues)
      : { ok: false, error: '骰子模块未加载' };
    const display = evaluated && evaluated.ok ? (evaluated.display || rawFormula) : (expression.display || rawFormula);
    const command = evaluated && evaluated.ok && evaluated.command ? evaluated.command : (expression.command || `.r ${String(display).replace(/\s+/g, '')}`);
    const isDice = Boolean((evaluated && evaluated.ok && evaluated.hasDice) || expression.isDice || expression.hasDice);
    const label = expression.contextLabel || item.ownerName || item.sourceBadge || '联动算式';
    const rollKey = `linkage:${item.id}:${index}`;
    const notes = evaluated && evaluated.ok && Array.isArray(evaluated.roundedNote) ? evaluated.roundedNote : [];
    const titleParts = [];
    if (notes.length) titleParts.push(notes.join('；'));
    if (evaluated && evaluated.ok && Number.isFinite(evaluated.expected)) titleParts.push(`期望约 ${fmt(evaluated.expected)} · 范围 ${fmt(evaluated.min)}~${fmt(evaluated.max)}`);
    return `<div class="play-calc-row linkage-calc-row" data-calc-key="${esc(rollKey)}">
      <div class="play-calc-head">
        <span class="play-calc-label">${esc(label)}</span>
        <code class="play-calc-formula">${esc(expression.snippet || rawFormula)}</code>
      </div>
      <div class="play-calc-result-wrap">
        <strong class="play-calc-result" title="${esc(titleParts.join(' · '))}">${esc(isDice ? display : `= ${display}`)}</strong>
        ${isDice ? `<div class="play-calc-actions">
          <button type="button" class="btn btn-soft btn-sm" data-action="copy-dice-command" data-command="${esc(command)}">复制 .r</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="roll-skill-dice" data-roll-key="${esc(rollKey)}" data-roll-expr="${esc(rawFormula)}" data-roll-label="${esc(label)}">掷骰</button>
        </div>` : ''}
      </div>
      ${isDice && evaluated && evaluated.ok ? renderPlayRollResultHtml(rollKey) : (!evaluated || !evaluated.ok ? `<span class="play-calc-error">${esc((evaluated && evaluated.error) || '无法计算')}</span>` : '')}
    </div>`;
  }

  function renderLinkageEntryHtml(item, derived, catalog, options = {}) {
    if (!item) return '';
    const badges = (Array.isArray(item.badges) ? item.badges : []).map(badge => `<span class="linkage-badge">${esc(badge)}</span>`).join('');
    const firstExpression = Array.isArray(item.expressions) && item.expressions.length ? item.expressions[0] : null;
    const exprChip = firstExpression
      ? `<span class="linkage-expr-chip">${esc(firstExpression.display || String(firstExpression.command || '').replace(/^\.r\s*/i, '') || firstExpression.formula)}</span>`
      : '';
    const customSum = current.linkageSummaries && typeof current.linkageSummaries[item.id] === 'string' ? current.linkageSummaries[item.id].trim() : '';
    const summaryText = customSum || item.summary || item.autoSummary || '';
    const isCustomSummary = Boolean(customSum || item.summaryCustomized);
    if (options.muted) {
      return `<div class="linkage-item is-muted" data-linkage-id="${esc(item.id)}">
        <div class="linkage-summary linkage-summary-muted">
          <span class="linkage-source-badge">${esc(item.sourceBadge || '联动')}</span>
          <strong class="linkage-owner">${esc(item.ownerName || '未命名来源')}</strong>
          <span class="linkage-summary-text${isCustomSummary ? ' is-custom' : ''}">${esc(summaryText || item.effectText || '')}</span>
          <button type="button" class="btn btn-soft btn-sm" data-action="toggle-mute-linkage" data-linkage-id="${esc(item.id)}">恢复显示</button>
        </div>
      </div>`;
    }
    const expressions = Array.isArray(item.expressions)
      ? item.expressions.map((expression, index) => renderLinkageExpressionHtml(item, expression, index, derived, catalog)).filter(Boolean).join('')
      : '';
    return `<details class="linkage-item" data-linkage-id="${esc(item.id)}">
      <summary class="linkage-summary">
        <span class="linkage-source-badge">${esc(item.sourceBadge || '联动')}</span>
        <strong class="linkage-owner">${esc(item.ownerName || '未命名来源')}</strong>
        ${badges ? `<span class="linkage-badges">${badges}</span>` : ''}
        <span class="linkage-summary-text${isCustomSummary ? ' is-custom' : ''}">${esc(summaryText)}</span>
        ${exprChip}
      </summary>
      <div class="linkage-detail">
        <div class="linkage-match">命中依据：${item.matchOrigin === 'manual' ? '手动指定目标' : '自动命中目标'}${Array.isArray(item.matchedTargets) && item.matchedTargets.length ? ` · ${esc(item.matchedTargets.join('、'))}` : ''}</div>
        <div class="linkage-effect-text">${esc(item.effectText || '（未填写效果原文）')}</div>
        ${expressions ? `<div class="linkage-expressions">${expressions}</div>` : ''}
        <div class="linkage-summary-editor">
          <label class="linkage-summary-label">缩略描述</label>
          <input type="text" class="input linkage-summary-input" maxlength="160" data-linkage-summary-input="${esc(item.id)}" value="${esc(summaryText)}" placeholder="自定义折叠时显示的缩略描述（回车或点保存）" autocomplete="off">
          <button type="button" class="btn btn-soft btn-sm" data-action="save-linkage-summary" data-linkage-id="${esc(item.id)}">保存</button>
          ${isCustomSummary ? `<button type="button" class="btn btn-ghost btn-sm" data-action="reset-linkage-summary" data-linkage-id="${esc(item.id)}">恢复自动</button>` : ''}
        </div>
        <div class="linkage-detail-foot"><button type="button" class="btn btn-ghost btn-sm" data-action="toggle-mute-linkage" data-linkage-id="${esc(item.id)}">在此技能隐藏</button></div>
      </div>
    </details>`;
  }

  function renderPlayLinkagePanel(row, linkages, derived, catalog) {
    const grantEffectHtml = row.owner && !row.owner.ownerActive ? renderGrantEffectsForSkill(row.skill, row.owner) : '';
    const specificActive = [...(linkages.grant || []), ...(linkages.specific || [])].filter(item => item && !item.muted);
    const globalActive = (linkages.global || []).filter(item => item && !item.muted);
    const muted = [...(linkages.grant || []), ...(linkages.specific || []), ...(linkages.global || [])].filter(item => item && item.muted);
    const activeCount = specificActive.length + globalActive.length;
    if (!grantEffectHtml && !specificActive.length && !globalActive.length && !muted.length) return '';
    const mutedCount = muted.length || linkages.mutedCount || 0;
    const specificHtml = specificActive.map(item => renderLinkageEntryHtml(item, derived, catalog)).join('');
    const globalHtml = globalActive.map(item => renderLinkageEntryHtml(item, derived, catalog)).join('');
    const mutedHtml = ui.skillShowMutedLinkages
      ? `<div class="linkage-muted-list">${muted.map(item => renderLinkageEntryHtml(item, derived, catalog, { muted: true })).join('')}</div>`
      : '';
    return `<section class="play-linkage-panel" aria-label="技能联动提醒">
      <div class="play-linkage-head">
        <h3>${icon('target')}联动提醒</h3>
        <span class="play-linkage-count">${activeCount ? `${activeCount} 条生效` : '暂无生效条目'}</span>
      </div>
      ${grantEffectHtml}
      ${specificHtml ? `<div class="linkage-list">${specificHtml}</div>` : ''}
      ${globalActive.length ? `<details class="linkage-global-group"><summary>通用提醒（${globalActive.length} 条）</summary><div class="linkage-global-body">${globalHtml}</div></details>` : ''}
      ${mutedCount ? `<div class="linkage-muted-bar">
        <span>已隐藏 ${mutedCount} 条联动</span>
        <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-show-muted-linkages">${ui.skillShowMutedLinkages ? '收起已隐藏' : '显示 / 恢复'}</button>
        ${mutedHtml}
      </div>` : ''}
    </section>`;
  }

  function renderPlaySkillDetail(row) {
    const skill = row.skill || {};
    const owner = row.owner || null;
    const isGrant = Boolean(owner);
    const def = getSkillProfession(skill.professionCode);
    const terms = searchTerms(ui.skillQuery);
    const name = String(skill.name || '').trim() || (isGrant ? '未命名法术' : '未命名技能');
    const derived = computeCharacter(current);
    const catalog = FORMULA.buildCatalog(current);
    const resolved = resolveSkillEffectsFor(skill);
    const linkages = collectSkillLinkagesForRow(row, derived, catalog);
    const ownerInactive = Boolean(owner && !owner.ownerActive);
    const ownerLabel = owner ? (owner.kind === 'base' ? '法术基盘底板' : owner.kind === 'core' ? '核心标志物' : '标志物') : '';
    const sourceLabel = isGrant
      ? `${ownerLabel} · ${owner.ownerName}`
      : (def ? `${def.name} · ${def.skillType}` : '普通技能');
    const equipState = skillEquipState(current, skill);
    const statusHtml = isGrant
      ? (ownerInactive ? `<span class="play-status-badge is-off">不可用</span>` : (row.active ? `<span class="play-status-badge is-on">已置顶</span>` : `<span class="play-status-badge">未置顶</span>`))
      : (row.active ? `<span class="play-status-badge is-on">已装配</span>` : `<span class="play-status-badge">${esc((equipState && !equipState.toggle && equipState.label) || '未装配')}</span>`);
    const tags = Array.isArray(row.tags) ? row.tags : [];
    const tagsRow = tags.length ? `<div class="play-tags-row">${tags.map(tag => `<span class="play-tag-chip">${highlight(tag, terms)}</span>`).join('')}</div>` : '';
    const headerActions = [];
    headerActions.push(`<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-skill-edit">${icon('edit')}编辑</button>`);
    headerActions.push(`<button type="button" class="fav-toggle ${row.favorite ? 'active' : ''}" data-action="toggle-favorite" aria-pressed="${row.favorite}">${icon('star')}${row.favorite ? esc(uiLabel('UI-SK-FAVORITED', '已收藏')) : esc(uiLabel('UI-SK-FAVORITE', '收藏'))}</button>`);
    if (owner) {
      if (owner.ownerActive) headerActions.push(`<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-grant-equipped" data-id="${esc(row.id)}" aria-pressed="${row.active}">${row.active ? icon('check') + '已置顶' : '置顶'}</button>`);
    } else if (equipState && equipState.toggle) {
      headerActions.push(`<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-skill-equipped" data-id="${esc(skill.id)}" aria-pressed="${equipState.active}">${equipState.active ? icon('check') + '已装配' : '装配'}</button>`);
    }
    headerActions.push(`<button type="button" class="btn btn-ghost btn-sm" data-action="copy-skill">${icon('copy')}${isGrant ? '复制法术' : '复制技能'}</button>`);
    if (terms.length) headerActions.push(helpDetails('PG-09', { className: 'ui-help-inline', title: '查看搜索高亮说明' }));
    const unavailableBanner = ownerInactive
      ? `<div class="grant-unavailable-banner" role="status">${icon('info')}<div><strong>${esc(uiCopy('DT-05').split('\n').join('').replace('{来源名}', owner.ownerName || '所属标志物'))}</strong></div></div>`
      : '';
    const linkWarning = '';
    const difficultyBadges = Array.from(new Set([...(linkages.specific || []), ...(linkages.global || [])]
      .filter(item => item && !item.muted)
      .flatMap(item => Array.isArray(item.badges) ? item.badges : [])
      .filter(badge => /^(?:施法|释放|施放)难度\s*[+\-＋－]/.test(String(badge))))).map(String);
    const metaParts = [];
    let difficultyShown = false;
    const metaFields = def ? def.fields.filter(field => field.role === 'meta' || field.role === 'badge') : [];
    metaFields.forEach(field => {
      const value = String((skill.fields && skill.fields[field.key]) ?? '').trim();
      if (!value) return;
      const label = field.label || field.key;
      let badgeHtml = '';
      if (/难度/.test(label) && difficultyBadges.length) {
        badgeHtml = difficultyBadges.map(badge => `<span class="play-meta-badge">${esc(badge)}</span>`).join('');
        difficultyShown = true;
      }
      metaParts.push(`<div class="play-meta-item"><span class="play-meta-label">${esc(label)}</span><strong class="play-meta-value">${esc(value)}</strong>${badgeHtml}</div>`);
    });
    if (difficultyBadges.length && !difficultyShown) {
      metaParts.push(`<div class="play-meta-item"><span class="play-meta-label">施法难度</span><span>${difficultyBadges.map(badge => `<span class="play-meta-badge">${esc(badge)}</span>`).join('')}</span></div>`);
    }
    if (def && def.code === 'yineng') {
      const category = skillCategoryOf(skill);
      metaParts.push(`<div class="play-meta-item"><span class="play-meta-label">灵术归类</span><strong class="play-meta-value">${category === 'exclusive' ? '专属灵术' : '通用灵术'}</strong></div>`);
    }
    const index = current.skills.findIndex(item => item.id === skill.id);
    let costChoiceHtml = '';
    if (def && def.code === 'qiyue') {
      const parsedCost = parseSkillCostText(skill.fields && skill.fields['代偿'], 'contract');
      const variableMax = parsedCost.spVariableMax + parsedCost.hpVariableMax;
      if (variableMax > 0) {
        costChoiceHtml = `<div class="skill-cost-choice play-cost-choice"><div class="skill-field-head"><label for="skillCostChoice_${index}">本次实际投入</label><span>${esc(uiCopy('FL-05', 0, { 可变上限: variableMax }))}</span></div><input id="skillCostChoice_${index}" class="input input-number" type="number" min="0" max="${esc(variableMax)}" step="any" data-bind="skills.${index}.costChoice" data-num="true" data-nullable="true" value="${skill.costChoice !== undefined && skill.costChoice !== null ? esc(String(skill.costChoice)) : ''}" placeholder="${esc(uiCopy('FL-05', 1))}"></div>`;
      }
    }
    const metaHtml = metaParts.length ? `<div class="play-meta-grid">${metaParts.join('')}</div>${costChoiceHtml}` : costChoiceHtml;
    const calcRows = Array.isArray(resolved.calcs) ? resolved.calcs : [];
    const bodySections = [];
    if (def) {
      ['description', 'effect', 'notes'].forEach(role => {
        def.fields.filter(field => field.role === role).forEach(field => {
          const rawField = String((skill.fields && skill.fields[field.key]) || '');
          const value = rawField.trim();
          if (!value) return;
          const lead = rawField.length - rawField.trimStart().length;
          bodySections.push({ label: field.label || field.key, html: renderAnnotatedEffectText(value, field.key, calcRows, derived, catalog, terms, lead) });
        });
      });
    } else {
      [['效果', skill.effect], ['描述', skill.description], ['备注', skill.notes]].forEach(([label, value]) => {
        const text = String(value || '').trim();
        if (text) bodySections.push({ label, html: renderAnnotatedEffectText(text, '', calcRows, derived, catalog, terms) });
      });
    }
    const personalNotes = String(skill.notes || '').trim();
    if (personalNotes) bodySections.push({ label: '个人备注', html: renderAnnotatedEffectText(personalNotes, '', calcRows, derived, catalog, terms) });
    const bodyHtml = bodySections.length
      ? `<div class="play-body">${bodySections.map(section => `<section class="play-body-section"><div class="play-body-label">${esc(section.label)}</div><div class="play-body-text">${section.html}</div></section>`).join('')}</div>`
      : '';
    const visibleCalcs = calcRows.filter(item => item && !item.deleted);
    const visibleBonuses = (Array.isArray(resolved.bonuses) ? resolved.bonuses : []).filter(item => item && !item.deleted);
    const applied = new Map(collectSkillBonusesFor().rows.map(item => [item.key, item]));
    const activeSkill = Boolean(row.active);
    const masterOn = skill.bonusEnabled !== false;
    const calcHtml = visibleCalcs.map(item => renderSkillPlayCalcRow(item, derived, catalog)).filter(Boolean).join('');
    const bonusHtml = visibleBonuses.map(item => {
      const evaluated = item.valid && FORMULA.evaluateLiveFormula ? FORMULA.evaluateLiveFormula(item.formula, catalog, derived.referenceValues) : { ok: false, error: item.error || '' };
      const appliedRow = activeSkill && masterOn && item.enabled ? applied.get(item.key) : null;
      const entry = appliedRow ? skillBonusEntry(derived, appliedRow.path) : null;
      const value = entry ? num(entry.value) : (evaluated && evaluated.ok ? evaluated.value : null);
      const effective = Boolean(entry && item.enabled);
      const status = effective ? '已生效' : (item.enabled ? '未生效' : '已关闭');
      const reasons = Array.isArray(item.reasons) && item.reasons.length ? item.reasons.join('、') : '';
      const toggle = `<label class="play-bonus-toggle"><input type="checkbox" data-skill-effect-enabled="${esc(item.key)}" ${item.enabled ? 'checked' : ''}><span>${item.enabled ? '开启' : '关闭'}</span></label>`;
      return `<div class="play-bonus-strip ${effective ? 'is-on' : ''}" title="${esc(reasons)}">
        <span class="play-bonus-target">${esc(item.targetLabel || item.target || '加成')} <b>${value === null ? '—' : esc(signed(value))}</b></span>
        <span class="play-bonus-state">${esc(status)}</span>
        ${toggle}
      </div>`;
    }).join('');
    const mentionChips = (Array.isArray(resolved.mentions) ? resolved.mentions : []).map(mention => {
      const value = mention && mention.key ? derived.referenceValues[mention.key] : undefined;
      if (typeof value !== 'number' || !Number.isFinite(value)) return '';
      return `<span class="play-ref-chip" title="${esc(mention.label || '')}"><span>${esc(mention.label || '')}</span><b>${esc(fmt(value))}</b></span>`;
    }).filter(Boolean).join('');
    const hasSettlement = Boolean(visibleCalcs.length || visibleBonuses.length || mentionChips);
    const formulaEditor = ui.skillFormulaEditorOpen ? renderSkillEffectsPanel(row) : '';
    const settlementHtml = hasSettlement || ui.skillFormulaEditorOpen
      ? `<section class="play-settlement-panel" aria-label="结算与掷骰">
          <div class="play-settlement-head">
            <h3>${icon('spark')}结算与掷骰</h3>
            <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-skill-formula-editor">${ui.skillFormulaEditorOpen ? '收起算式编辑' : '调整算式 / +自填'}</button>
          </div>
          ${calcHtml ? `<div class="play-calc-list">${calcHtml}</div>` : ''}
          ${bonusHtml ? `<div class="play-bonus-list">${bonusHtml}</div>` : ''}
          ${mentionChips && !ui.skillFormulaEditorOpen ? `<div class="play-ref-row">${mentionChips}</div>` : ''}
          ${ui.skillFormulaEditorOpen ? `<div class="play-formula-editor">${formulaEditor}</div>` : ''}
        </section>`
      : '';
    const addSettlementEntry = !hasSettlement && !ui.skillFormulaEditorOpen
      ? `<div class="play-add-settlement"><button type="button" class="btn btn-soft btn-sm" data-action="toggle-skill-formula-editor">${icon('plus')}添加算式/加成</button></div>`
      : '';
    const linkageHtml = renderPlayLinkagePanel(row, linkages, derived, catalog);
    const foot = `<div class="skill-detail-foot play-foot">
          <span class="skill-foot-note">${icon('check')}已自动保存</span>
          <div class="skill-detail-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="workshop-send-skill" data-id="${esc(skill.id)}">${icon('upload')}${esc(uiLabel('UI-WS-SEND-SKILL', '发到工坊'))}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="open-skill-parse" data-mode="apply" data-id="${esc(skill.id)}">${icon('edit')}${esc(uiLabel('UI-SK-REPARSE', '粘贴原文重新解析'))}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-skill-edit">${icon('edit')}编辑</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="copy-skill">${icon('copy')}${esc(uiLabel('UI-SK-COPY', '复制技能'))}</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="delete-skill" data-id="${esc(skill.id)}">${icon('trash')}${esc(uiLabel('UI-SK-DELETE', '删除技能'))}</button>
          </div>
        </div>`;
    return `<div class="skill-detail-inner play-skill-detail ${isGrant ? 'grant-skill-detail' : ''} ${ownerInactive ? 'is-unavailable' : ''}">
      <div class="play-head">
        <div class="play-head-main">
          <div class="play-title-row">
            <h2 class="play-title">${highlight(name, terms)}</h2>
            <span class="play-origin-badge">${esc(sourceLabel)}</span>
            ${statusHtml}
          </div>
          ${tagsRow}
        </div>
        <div class="play-head-actions">${headerActions.join('')}</div>
      </div>
      ${unavailableBanner}
      ${linkWarning}
      ${metaHtml}
      ${bodyHtml}
      ${addSettlementEntry}
      ${settlementHtml}
      ${linkageHtml}
      ${foot}
    </div>`;
  }

  function skillBindingSelectHTML(skill, index) {
    const show = Boolean((current.profile && current.profile.cls === '魔法师') || skill.grantedBy);
    if (!show) return '';
    const settings = normalizeSkillSettings(current.skillSettings);
    const binding = normalizeGrantedBy(skill.grantedBy);
    const currentValue = binding ? (binding.kind === 'base' ? 'base' : `${binding.kind}:${binding.markerId}`) : '';
    const options = [
      `<option value="" ${currentValue === '' ? 'selected' : ''}>不绑定（普通技能，占法术位）</option>`,
      `<option value="base" ${currentValue === 'base' ? 'selected' : ''}>法术基盘底板</option>`,
    ];
    if (settings.magicCore) {
      const value = `core:${settings.magicCore.id}`;
      options.push(`<option value="${esc(value)}" ${currentValue === value ? 'selected' : ''}>核心标志物 · ${esc(settings.magicCore.name || '核心标志物')}</option>`);
    }
    settings.magicMarkers.forEach(marker => {
      const value = `marker:${marker.id}`;
      const markerName = String(marker.name || '').trim() || '未命名标志物';
      options.push(`<option value="${esc(value)}" ${currentValue === value ? 'selected' : ''}>标志物 · ${esc(markerName)}（${marker.equipped !== false ? '已装载' : '未装载'}）</option>`);
    });
    return `<div class="field skill-binding-field"><div class="skill-field-head"><label for="skillBinding_${index}">绑定到法术基盘 / 标志物</label><span>绑定后不占法术位，由所属标志物的装载状态决定是否可用</span></div><select id="skillBinding_${index}" class="select" data-action="change-skill-binding" data-id="${esc(skill.id)}" aria-label="标志物与法术基盘绑定">${options.join('')}</select></div>`;
  }

  function renderSkillDetailHTML() {
    const selectedRow = getSelectedRow();
    const skill = selectedRow ? selectedRow.skill : null;
    if (!skill) {
      if (!getUnifiedSpellRows().length) {
        return `<div class="skill-detail-empty"><div class="empty-state"><div class="empty-icon">${icon('skills')}</div><p>${esc(uiCopy('PG-05'))}</p><div style="margin-top:18px"><button type="button" class="btn btn-primary btn-lg" data-action="add-skill">${icon('plus')}${esc(uiLabel('UI-SK-FIRST', '添加第一项技能'))}</button></div></div></div>`;
      }
      const terms = searchTerms(ui.skillQuery);
      const heading = ui.skillQuery.trim() ? `没有找到「${esc(ui.skillQuery.trim())}」` : '这一条件没有匹配的技能';
      return `<div class="skill-detail-empty"><div class="empty-state"><div class="empty-icon">${icon('search')}</div><h3>${heading}</h3><p>${esc(terms.length > 1 ? uiCopy('PG-07') : uiCopy('PG-08'))}</p><div style="margin-top:8px"><button type="button" class="btn btn-soft" data-action="reset-skill-search">${esc(uiLabel('UI-SK-CLEAR-FILTER', '清除搜索与筛选'))}</button></div></div></div>`;
    }
    if (!ui.skillEditMode) return renderPlaySkillDetail(selectedRow);
    const index = current.skills.findIndex(s => s.id === skill.id);
    const owner = selectedRow.owner || null;
    const ownerInactive = Boolean(owner && !owner.ownerActive);
    const ownerLabel = owner ? (owner.kind === 'base' ? '法术基盘底板' : owner.kind === 'core' ? '核心标志物' : '标志物') : '';
    const pinned = skill.equipped !== false;
    const terms = searchTerms(ui.skillQuery);
    const def = getSkillProfession(skill.professionCode);
    let typeLine = '';
    let mechanicLine = '';
    let fieldsHtml;
    if (def) {
      typeLine = `<div class="skill-type-row"><span class="skill-type-badge">${esc(def.name)} · ${esc(def.skillType)}</span><span class="skill-type-note">${esc(copyLine('DT-09', 0))}</span></div>`;
      if (def.code === 'yineng') {
        const category = skillCategoryOf(skill);
        const held = exclusiveCountFor(current);
        const exclusiveMax = equipCapacityFor(current, 'yineng', 'exclusive');
        mechanicLine = `<div class="skill-category-row"><span class="skill-category-label">灵术归类</span><div class="skill-category-choices" role="group" aria-label="灵术归类"><button type="button" class="skill-category-btn ${category === 'general' ? 'active' : ''}" data-action="set-skill-category" data-category="general" aria-pressed="${category === 'general'}">通用灵术</button><button type="button" class="skill-category-btn ${category === 'exclusive' ? 'active' : ''}" data-action="set-skill-category" data-category="exclusive" aria-pressed="${category === 'exclusive'}">专属灵术</button></div><span class="skill-category-hint">${esc(category === 'exclusive' ? uiCopy('FL-04', 0, { 已持有: held, 持有上限: exclusiveMax }) : uiCopy('FL-04', 1))}</span></div>`;
      }
      let costChoiceHtml = '';
      if (def.code === 'qiyue') {
        const parsedCost = parseSkillCostText(skill.fields && skill.fields['代偿'], 'contract');
        const variableMax = parsedCost.spVariableMax + parsedCost.hpVariableMax;
        if (variableMax > 0) {
          costChoiceHtml = `<div class="skill-cost-choice"><div class="skill-field-head"><label for="skillCostChoice_${index}">本次实际投入</label><span>${esc(uiCopy('FL-05', 0, { 可变上限: variableMax }))}</span></div><input id="skillCostChoice_${index}" class="input input-number" type="number" min="0" max="${esc(variableMax)}" step="any" data-bind="skills.${index}.costChoice" data-num="true" data-nullable="true" value="${skill.costChoice !== undefined && skill.costChoice !== null ? esc(String(skill.costChoice)) : ''}" placeholder="${esc(uiCopy('FL-05', 1))}"></div>`;
        }
      }
      fieldsHtml = `<div class="skill-fields skill-structured-fields">${renderStructuredSkillFields(skill, index, def)}${costChoiceHtml}<div class="field skill-structured-field skill-personal-notes"><div class="skill-field-head"><label for="skillNotesInput">个人备注</label><span>${esc(copyLine('FL-03', 0))}</span></div><textarea id="skillNotesInput" class="textarea textarea-auto skill-notes-input" data-bind="skills.${index}.notes" placeholder="${esc(copyLine('FL-03', 1))}">${esc(skill.notes || '')}</textarea></div></div>`;
    } else {
      fieldsHtml = '';
    }
    const ownerSource = owner
      ? `<div class="grant-detail-source">${icon('bookmark')}<span>${esc(ownerLabel)} · ${esc(owner.ownerName)} · <b class="${ownerInactive ? 'unavailable' : 'pinned'}">${ownerInactive ? '不可用' : (pinned ? '已置顶' : '未置顶')}</b></span></div>`
      : '';
    const ownerBanner = ownerInactive
      ? `<div class="grant-unavailable-banner" role="status">${icon('info')}<div><strong>${esc(uiCopy('DT-05').split('\n').join('').replace('{来源名}', owner.ownerName || '所属标志物'))}</strong></div></div>`
      : '';
    return `<div class="skill-detail-inner grant-skill-detail edit-skill-detail ${owner ? 'is-grant-bound' : ''} ${ownerInactive ? 'is-unavailable' : ''}">
      ${renderSkillEditBanner()}
      <div class="skill-detail-top"><div><div class="eyebrow">SKILL ENTRY · 第 ${String(index + 1).padStart(2, '0')} 项</div>${ownerSource}</div><div class="skill-detail-tools">${owner && owner.ownerActive ? `<button type="button" class="btn btn-ghost btn-sm" data-action="toggle-grant-equipped" data-id="${esc(skill.id)}" aria-pressed="${pinned}">${pinned ? icon('check') + '已置顶' : '置顶'}</button>` : ''}<button type="button" class="fav-toggle ${skill.favorite ? 'active' : ''}" data-action="toggle-favorite" aria-pressed="${skill.favorite}">${icon('star')}${skill.favorite ? esc(uiLabel('UI-SK-FAVORITED', '已收藏')) : esc(uiLabel('UI-SK-FAVORITE', '收藏'))}</button>${terms.length ? helpDetails('PG-09', { className: 'ui-help-inline', title: '查看搜索高亮说明' }) : ''}</div></div>
      ${ownerBanner}
      <input class="skill-title-input" type="text" data-bind="skills.${index}.name" value="${esc(skill.name)}" placeholder="${esc(copyLine('DT-09', 1))}" aria-label="技能名称" autocomplete="off" maxlength="100">
      ${typeLine}
      ${mechanicLine}
      ${fieldsHtml}
      ${skillBindingSelectHTML(skill, index)}
      <div class="field linkage-targets-field"><label for="skillLinkageTargets_${index}">本技能可联动强化的目标（可选）</label><input id="skillLinkageTargets_${index}" class="input" type="text" maxlength="300" data-bind="skills.${index}.linkageTargets" value="${esc(skill.linkageTargets || '')}" placeholder="例如：拳脚、圣诞、火球术（用顿号或逗号分隔，供其他技能联动识别）" autocomplete="off"></div>
      ${selectedRow ? renderSkillEffectsPanel(selectedRow) : ''}
      ${owner ? renderGrantEffectsForSkill(skill, owner) : ''}
      ${def && def.code === 'mofa' ? renderGrantEnhancementReminders({ name: skill.name, fields: skill.fields }) : ''}
      <div class="skill-detail-foot">
        <span class="skill-foot-note">${icon('check')}${esc(copyLine('DT-09', 2))}</span>
        <div class="skill-detail-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="workshop-send-skill" data-id="${esc(skill.id)}">${icon('upload')}${esc(uiLabel('UI-WS-SEND-SKILL', '发到工坊'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="open-skill-parse" data-mode="apply" data-id="${esc(skill.id)}">${icon('edit')}${esc(uiLabel('UI-SK-REPARSE', '粘贴原文重新解析'))}</button><button type="button" class="btn btn-primary btn-sm" data-action="toggle-skill-edit">${icon('check')}完成编辑</button><button type="button" class="btn btn-ghost btn-sm" data-action="copy-skill">${icon('copy')}${esc(uiLabel('UI-SK-COPY', '复制技能'))}</button><button type="button" class="btn btn-danger btn-sm" data-action="delete-skill" data-id="${esc(skill.id)}">${icon('trash')}${esc(uiLabel('UI-SK-DELETE', '删除技能'))}</button></div>
      </div>
    </div>`;
  }

  function updateSkillResultMeta(visible) {
    const meta = $('#skillCount');
    if (!meta) return;
    const terms = searchTerms(ui.skillQuery);
    const total = getUnifiedSpellRows().length;
    meta.innerHTML = ui.skillQuery.trim() || (ui.skillFilter && ui.skillFilter !== 'all')
      ? `找到 <strong>${visible.length}</strong> 项${total ? ` / 共 ${total} 项` : ''}`
      : `共 <strong>${total}</strong> 项技能`;
    const hint = $('#skillMetaHint');
    if (hint) hint.textContent = terms.length > 1 ? uiCopy('PG-03', 1, { 关键词数量: terms.length }) : uiCopy('PG-03', 0);
  }

  function refreshSkillFiltersOnly() {
    const wrap = $('#skillFilters');
    if (wrap) wrap.innerHTML = renderSkillFilters();
  }

  function refreshSkillListOnly(preserveScroll = false) {
    const list = $('#skillList');
    if (!list) return;
    const savedScroll = list.scrollTop;
    const visible = getVisibleSkills();
    list.innerHTML = renderSkillListHTML(visible);
    if (preserveScroll) list.scrollTop = savedScroll;
    updateSkillResultMeta(visible);
    refreshSkillFiltersOnly();
  }

  function refreshSkillDetailOnly() {
    const detail = $('#skillDetail');
    if (!detail) return;
    detail.innerHTML = mobileDetailBar('skills', currentSkillDetailName()) + renderSkillDetailHTML();
    autoGrowAll(detail);
  }

  /** 刷新技能详情但保留联动折叠项的展开状态（掷骰、保存 / 恢复缩略描述等原地更新共用）。 */
  function refreshSkillDetailPreservingLinkages() {
    const detail = $('#skillDetail');
    const openIds = new Set(Array.from(detail ? detail.querySelectorAll('.linkage-item[open]') : []).map(node => node.dataset.linkageId).filter(Boolean));
    const globalOpen = Boolean(detail && detail.querySelector('.linkage-global-group[open]'));
    refreshSkillDetailOnly();
    const refreshed = $('#skillDetail');
    if (!refreshed) return;
    if (globalOpen) {
      const globalGroup = refreshed.querySelector('.linkage-global-group');
      if (globalGroup) globalGroup.open = true;
    }
    refreshed.querySelectorAll('.linkage-item').forEach(node => {
      if (node.dataset.linkageId && openIds.has(node.dataset.linkageId)) node.open = true;
    });
  }

  function updateSkillResults(selectVisible = true) {
    if (selectVisible) ensureSkillSelection(true);
    refreshSkillListOnly();
    refreshSkillDetailOnly();
  }

  function resetSkillSearch() {
    ui.skillQuery = '';
    ui.skillFilter = 'all';
    const input = $('#skillSearch');
    if (input) input.value = '';
    const clear = $('#skillSearchClear');
    if (clear) clear.hidden = true;
    const list = $('#skillList');
    if (list) { ensureSkillSelection(true); updateSkillResults(false); }
    else renderRoute({ keepScroll: true });
  }

  function updateSearchClearVisibility() {
    const clear = $('#skillSearchClear');
    if (clear) clear.hidden = !(($('#skillSearch')?.value || '').trim()) && (!ui.skillFilter || ui.skillFilter === 'all');
  }

  // ------------------------------------------------------------------------
  // Mage spell base: modular markers, granted spells, enhancement reminders
  // ------------------------------------------------------------------------

  function mageSkillDef() {
    return getSkillProfession('mofa');
  }

  /** Reminders only: feature effects whose 适用检索 matches a feature/name, plus all active casting effects. */
  function renderGrantEnhancementReminders(spellLike) {
    const active = activeMarkerEnhancements(current);
    if (!active.length) return '';
    const specific = active.filter(item => item.kind === 'feature' && MAGIC_TOOLS.enhancementMatchesSpell(item, spellLike));
    const general = active.filter(item => item.kind === 'casting');
    if (!specific.length && !general.length) return '';
    const row = (item, suffix) => `<div class="marker-reminder-row kind-${esc(item.kind)}"><span class="marker-reminder-badge">${esc(MARKER_ENHANCEMENT_LABELS[item.kind] || item.kind)}</span><div><div class="marker-reminder-meta"><strong>${esc(item.ownerName)}</strong>${item.target.trim() ? `<span>${esc(suffix)}${esc(item.target.trim())}</span>` : ''}</div><div class="marker-reminder-effect">${esc(item.effect.trim() || '（尚未填写效果原文）')}</div></div></div>`;
    return `<div class="marker-spell-reminders"><div class="marker-reminders-head">${icon('spark')}${esc(copyLine('MAG-12', 2))}</div>
      ${specific.map(item => row(item, '适用检索：')).join('')}
      ${general.length ? `<div class="marker-reminders-subhead">${esc(copyLine('MAG-12', 3))}</div>${general.map(item => row(item, '')).join('')}` : ''}
    </div>`;
  }

  /** 给魔法的效果 is shown on the spells granted by that same marker, even while it is unloaded. */
  function renderGrantEffectsForSkill(skill, owner) {
    if (!skill || !owner) return '';
    const allOwnEffects = grantEffectsForSkill(skill, owner).filter(item => item.kind === 'grant');
    const ownGrants = skillsGrantedBy(current, owner.kind, owner.markerId);
    const spellForms = gift => {
      const full = MAGIC_TOOLS.normalizeSpellName(gift && gift.name).toLowerCase();
      const base = full.replace(/[（(][^（）()]*[）)]$/, '').trim();
      return [full, base].filter(Boolean);
    };
    // Match the named spells in the effect text against this owner's granted spells. If the original names none
    // (very loose wording), fall back to showing the effect on the owner's granted spells; no cross-marker leak.
    const own = allOwnEffects.filter(item => {
      const wording = MAGIC_TOOLS.normalizeSpellName(item.effect).toLowerCase();
      const mentioned = ownGrants.filter(gift => spellForms(gift).some(name => wording.includes(name)));
      return mentioned.length ? mentioned.some(gift => gift.id === skill.id) : true;
    });
    if (!own.length) return '';
    const mag12 = uiCopy('MAG-12', 0, { 名称: owner.ownerName }).split('\n');
    const sourceLine = owner.kind === 'core' ? (mag12[1] || '') : (mag12[0] || '');
    return `<div class="marker-spell-reminders grant-effect-reminders"><div class="marker-reminders-head">${icon('bookmark')}${esc(MARKER_ENHANCEMENT_LABELS.grant)} <small>${esc(sourceLine)}</small></div>
      ${own.map(item => `<div class="marker-reminder-row kind-grant"><span class="marker-reminder-badge">${esc(MARKER_ENHANCEMENT_LABELS.grant)}</span><div><div class="marker-reminder-meta"><strong>${esc(item.ownerName)}</strong><span>所属标志物${owner.ownerActive ? '已装载' : '未装载'}</span></div><div class="marker-reminder-effect">${esc(item.effect.trim() || '（尚未填写效果原文）')}</div></div></div>`).join('')}
    </div>`;
  }

  function markerBindingKey(ownerKind, markerId = '') {
    return ownerKind === 'base' ? 'base' : `${ownerKind}:${markerId}`;
  }

  function renderMarkerGrantList(ownerKind, marker) {
    const markerId = marker ? marker.id : '';
    const ownerKey = markerBindingKey(ownerKind, markerId);
    const list = skillsGrantedBy(current, ownerKind, markerId);
    const rows = list.map(skill => {
      const name = String(skill.name || '').trim() || '未命名法术';
      return `<div class="marker-grant-item">
        <button type="button" class="marker-grant-open" data-action="open-skill" data-id="${esc(skill.id)}" title="在技能列表中查看并编辑这项法术"><span class="marker-grant-copy"><strong>${esc(name)}</strong><small>${skill.equipped === false ? '未置顶' : '已置顶'} · 可编辑技能</small></span><span class="marker-grant-go">查看 →</span></button>
        <button type="button" class="btn btn-ghost btn-sm" data-action="unbind-marker-skill" data-id="${esc(skill.id)}">解除绑定</button>
      </div>`;
    }).join('');
    const unbound = current.skills.filter(skill => !skill.grantedBy).slice().sort((a, b) => {
      const rank = skill => skill.professionCode === 'mofa' ? 0 : 1;
      return rank(a) - rank(b);
    });
    const bindRow = unbound.length
      ? `<div class="marker-bind-existing-row">
          <select class="select" data-bind-existing-select="${esc(ownerKey)}" aria-label="选择要绑定到此来源的已有技能">
            <option value="">选择已有技能…</option>
            ${unbound.map(skill => {
              const def = getSkillProfession(skill.professionCode);
              const name = String(skill.name || '').trim() || '未命名技能';
              const type = def ? ` · ${def.name}${def.skillType}` : '';
              return `<option value="${esc(skill.id)}">${esc(name + type)}</option>`;
            }).join('')}
          </select>
          <button type="button" class="btn btn-soft btn-sm" data-action="bind-existing-skill" data-owner-kind="${esc(ownerKind)}" data-marker-id="${esc(markerId)}">绑定已有技能</button>
        </div>`
      : `<div class="marker-bind-existing-row marker-bind-empty">当前所有技能均已绑定，可直接新建或从官方库添加。</div>`;
    return `${list.length ? `<div class="marker-grant-list">${rows}</div>` : `<div class="marker-empty-inline">${icon('info')}<span>${esc(uiCopy('MAG-10'))}</span></div>`}${bindRow}`;
  }

  function renderMarkerEnhancements(marker, path) {
    const list = Array.isArray(marker.enhancements) ? marker.enhancements : [];
    if (!list.length) {
      return `<div class="marker-empty-inline">${icon('info')}<span>${esc(copyLine('MAG-08', 1))}</span></div>`;
    }
    const kindHints = {
      grant: copyLine('MAG-02', 0),
      feature: copyLine('MAG-02', 1),
      casting: copyLine('MAG-02', 2),
      '': copyLine('MAG-02', 3),
    };
    return `<div class="marker-enh-list">${list.map((rawEnh, index) => {
      const kind = MAGIC_TOOLS.normalizeEnhancementKind(rawEnh.kind);
      const bind = `${path}.enhancements.${index}`;
      return `<div class="marker-enh-card kind-${kind || 'unset'}">
        <div class="marker-enh-head">
          <label class="marker-enh-kind-wrap"><span>效果类型</span><select class="select marker-enh-kind" data-bind="${esc(bind)}.kind" data-enh-kind-bind="true" aria-label="第 ${index + 1} 条效果的类型"><option value="" ${kind === '' ? 'selected' : ''}>${esc(copyLine('MAG-09', 0))}</option>${MARKER_ENHANCEMENT_KINDS.map(code => `<option value="${code}" ${kind === code ? 'selected' : ''}>${esc(MARKER_ENHANCEMENT_LABELS[code] || code)}</option>`).join('')}</select></label>
          <span class="marker-enh-hint">${esc(kindHints[kind] || kindHints[''])}</span>
          <button type="button" class="icon-btn danger" data-action="delete-marker-enhancement" data-path="${esc(path)}" data-index="${index}" title="${esc(copyLine('MAG-09', 5))}" aria-label="移除第 ${index + 1} 条效果记录">${icon('trash')}</button>
        </div>
        ${kind === 'feature' ? `<label class="marker-enh-field"><span>${esc(copyLine('MAG-09', 2))}</span><input class="input" type="text" data-bind="${esc(bind)}.target" value="${esc(rawEnh.target || '')}" placeholder="${esc(copyLine('MAG-09', 3))}" autocomplete="off"></label>` : ''}
        <label class="marker-enh-field"><span>${kind === 'grant' ? '给魔法的效果原文' : kind === 'casting' ? '影响施法本身的效果原文' : kind === 'feature' ? '加强效果原文' : '效果原文'}</span><textarea class="textarea textarea-auto" data-bind="${esc(bind)}.effect" placeholder="${esc(copyLine('MAG-09', 4))}">${esc(rawEnh.effect || '')}</textarea></label>
      </div>`;
    }).join('')}</div>`;
  }

  function selectedMarkerEntry() {
    const settings = current.skillSettings;
    if (settings.magicCore && settings.magicCore.id === ui.selectedMarkerId) return { kind: 'core', marker: settings.magicCore, path: 'skillSettings.magicCore' };
    const index = settings.magicMarkers.findIndex(marker => marker.id === ui.selectedMarkerId);
    if (index >= 0) return { kind: 'normal', marker: settings.magicMarkers[index], path: `skillSettings.magicMarkers.${index}`, index };
    return null;
  }

  function ensureMarkerSelection() {
    const settings = current.skillSettings;
    if (ui.selectedMarkerId === settings.magicCore?.id) return;
    if (settings.magicMarkers.some(marker => marker.id === ui.selectedMarkerId)) return;
    if (settings.magicCore) { ui.selectedMarkerId = settings.magicCore.id; return; }
    const first = settings.magicMarkers.find(marker => marker.equipped !== false) || settings.magicMarkers[0] || null;
    ui.selectedMarkerId = first ? first.id : null;
  }

  function renderMarkerEditorHTML() {
    const entry = selectedMarkerEntry();
    if (!entry) {
      return `<div class="skill-detail-empty marker-editor-empty"><div class="empty-state"><div class="empty-icon">${icon('bookmark')}</div><h3>${esc(uiLabel('UI-SK-WORKSHOP-TITLE', '为法术基盘装上标志物'))}</h3><p>${esc(uiCopy('MAG-05'))}</p><div class="marker-empty-actions"><button type="button" class="btn btn-primary btn-sm" data-action="add-magic-core">${icon('plus')}${esc(uiLabel('UI-SK-ADD-CORE-MARKER', '记录核心标志物'))}</button><button type="button" class="btn btn-soft btn-sm" data-action="add-magic-marker">${icon('plus')}${esc(uiLabel('UI-SK-ADD-MARKER', '添加普通标志物'))}</button></div></div></div>`;
    }
    const { marker, path, kind } = entry;
    const isCore = kind === 'core';
    const ownerKind = isCore ? 'core' : 'marker';
    const boundCount = skillsGrantedBy(current, ownerKind, marker.id).length;
    const active = isCore || marker.equipped !== false;
    const name = marker.name.trim() || (isCore ? '未记录名称的核心标志物' : '未命名标志物');
    const markerCap = magicMarkerCapacityFor(current);
    const mag06 = uiCopy('MAG-06', 0, { 当前上限: markerCap }).split('\n');
    return `<div class="marker-detail-inner ${active ? '' : 'is-unloaded'}">
      <div class="skill-detail-top"><div><div class="eyebrow">${isCore ? 'CORE ARTIFACT · 核心标志物' : 'MODULAR MARKER · 基盘标志物'}</div><div class="marker-editor-state">${isCore ? `<span class="marker-state-pill core">${icon('spark')}${esc(mag06[0] || '')}</span>` : `<span class="marker-state-pill ${active ? 'on' : 'off'}">${active ? icon('check') + esc(mag06[1] || '') : esc(mag06[2] || '')}</span>`} ${helpDetails('MAG-06', { className: 'ui-help-inline', title: '查看标志物装载说明', vars: { 当前上限: markerCap } })}</div></div><button type="button" class="btn btn-danger btn-sm" data-action="delete-marker" data-id="${esc(marker.id)}">${icon('trash')}${isCore ? esc(uiLabel('UI-SK-DELETE-CORE-MARKER', '移除核心标志物')) : esc(uiLabel('UI-SK-DELETE-MARKER', '删除标志物'))}</button></div>
      <div class="marker-raw-toolbar"><button type="button" class="btn btn-soft btn-sm" data-action="open-marker-raw-parse" data-path="${esc(path)}">${icon('edit')}${esc(uiLabel('UI-SK-PASTE-MARKER-RAW', '粘贴标志物原文 · 解析简介与分条效果'))}</button><small>${esc(copyLine('MAG-08', 0))}</small></div>
      <input class="skill-title-input marker-name-input" type="text" data-bind="${esc(path)}.name" data-marker-rerender="true" value="${esc(marker.name)}" placeholder="${esc(isCore ? copyLine('MAG-07', 0) : copyLine('MAG-07', 1))}" aria-label="标志物名称" autocomplete="off" maxlength="120">
      <div class="marker-basic-grid">
        <div class="field"><label for="markerQuality">品质 / 等级</label><input id="markerQuality" class="input" type="text" data-bind="${esc(path)}.quality" value="${esc(marker.quality)}" placeholder="${esc(copyLine('MAG-07', 2))}" autocomplete="off"></div>
        ${!isCore ? `<div class="field"><label>装载状态</label><div class="marker-status-control"><button type="button" class="marker-equip-toggle big ${active ? 'on' : ''}" data-action="toggle-marker-equipped" data-id="${esc(marker.id)}" aria-pressed="${active}">${active ? icon('check') + '已装载 · 点击卸下' : '未装载 · 点击装载'}</button></div></div>` : ''}
      </div>
      <div class="field marker-description-field"><div class="skill-field-head"><label for="markerDescription">简介</label></div><textarea id="markerDescription" class="textarea textarea-auto" data-bind="${esc(path)}.description" placeholder="${esc(copyLine('MAG-07', 3))}">${esc(marker.description)}</textarea></div>

      <section class="marker-section marker-grants-section">
        <div class="marker-section-head"><div><p class="panel-kicker">GRANTED SPELLS · 不占用法术位</p><h3>${icon('scroll')}${esc(uiLabel('UI-SK-MARKER-GRANTS-TITLE', '标志物给予的额外法术'))} <span class="chip chip-teal">${boundCount} 项</span></h3><p>${esc(copyLine('MAG-11', 0))}</p></div><div class="marker-add-actions"><button type="button" class="btn btn-primary btn-sm" data-action="open-marker-parse" data-owner-kind="${esc(ownerKind)}" data-marker-id="${esc(marker.id)}">${icon('edit')}${esc(uiLabel('UI-SK-PARSE', '粘贴技能原文解析'))}</button><button type="button" class="btn btn-soft btn-sm" data-action="open-marker-link" data-owner-kind="${esc(ownerKind)}" data-marker-id="${esc(marker.id)}">${icon('scroll')}${esc(uiLabel('UI-SK-LINK-OFFICIAL', '从官方技能库添加'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="add-marker-spell-blank" data-owner-kind="${esc(ownerKind)}" data-marker-id="${esc(marker.id)}">${icon('plus')}${esc(uiLabel('UI-SK-ADD-GRANT-BLANK', '空白自填法术'))}</button></div></div>
        ${!active ? `<div class="marker-unloaded-note">${icon('info')}<span>${esc(copyLine('MAG-11', 1))}</span></div>` : ''}
        ${renderMarkerGrantList(ownerKind, marker)}
      </section>

      <section class="marker-section marker-enh-section">
        <div class="marker-section-head"><div><p class="panel-kicker">EFFECTS · 三类效果记录与提醒</p><h3>${icon('spark')}${esc(uiLabel('UI-SK-MARKER-EFFECTS-TITLE', '标志物效果'))} <span class="chip chip-gold">${marker.enhancements.length} 条</span></h3><p>${esc(copyLine('MAG-02', 4))}</p><div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">${helpDetails('MAG-02', { className: 'ui-help-inline', title: '查看三类效果说明' })}${helpDetails('MAG-09', { className: 'ui-help-inline', title: '查看效果填写说明' })}</div></div><div class="marker-add-actions"><button type="button" class="btn btn-soft btn-sm" data-action="add-marker-enhancement" data-kind="grant" data-path="${esc(path)}">${icon('plus')}${esc(uiLabel('UI-SK-GRANT-EFFECT-MAGIC', '给魔法的效果'))}</button><button type="button" class="btn btn-soft btn-sm" data-action="add-marker-enhancement" data-kind="feature" data-path="${esc(path)}">${icon('plus')}${esc(uiLabel('UI-SK-GRANT-EFFECT-FEATURE', '加强特定特征的法术'))}</button><button type="button" class="btn btn-soft btn-sm" data-action="add-marker-enhancement" data-kind="casting" data-path="${esc(path)}">${icon('plus')}${esc(uiLabel('UI-SK-GRANT-EFFECT-CASTING', '影响施法本身的效果'))}</button></div></div>
        ${renderMarkerEnhancements(marker, path)}
      </section>

      <div class="field marker-notes-field"><div class="skill-field-head"><label for="markerNotes">标志物备注</label></div><textarea id="markerNotes" class="textarea textarea-auto" data-bind="${esc(path)}.notes" placeholder="${esc(copyLine('MAG-07', 4))}">${esc(marker.notes)}</textarea></div>
      <div class="skill-detail-foot"><span class="skill-foot-note">${icon('check')}${esc(uiCopy('DT-08', 3))} · ${esc(name)}</span><span class="marker-foot-tip">${esc(mag06[3] || '')}</span></div>
    </div>`;
  }

  function renderMagicKitLiveSummary(c) {
    const allGrants = ((c && c.skills) || []).filter(skill => grantedSkillOwner(c, skill));
    const activeGrants = allGrants.filter(skill => { const owner = grantedSkillOwner(c, skill); return owner && owner.ownerActive; });
    const activeEffects = activeMarkerEnhancements(c);
    const liveLine1 = uiCopy('MAG-14', 0, { 总数: allGrants.length, 生效数: activeGrants.length }).split('\n')[0] || '';
    const liveLine2 = uiCopy('MAG-14', 0, { 生效数: activeEffects.length }).split('\n')[1] || '';
    return `<div class="magic-kit-live">
      <div class="mk-live-block">
        <div class="mk-live-head"><span>${icon('skills')}${esc(liveLine1)}</span><div class="mk-base-spell-actions"><button type="button" class="btn-link" data-action="open-marker-parse" data-owner-kind="base" data-marker-id="" title="粘贴底板附赠额外法术的原文并解析">＋底板附赠法术·原文解析</button><button type="button" class="btn-link" data-action="open-marker-link" data-owner-kind="base" data-marker-id="" title="链接官方技能作为底板附赠额外法术">链接官方</button></div></div>
        <div class="mk-live-foot">${icon('spark')}<span>${esc(liveLine2)}</span></div>
      </div>
    </div>`;
  }

  function renderMagicKitPanel() {
    if (!current.profile || current.profile.cls !== '魔法师') return '';
    ensureMarkerSelection();
    const settings = normalizeSkillSettings(current.skillSettings);
    const markerCap = magicMarkerCapacityFor(current);
    const markerOn = equippedMarkerCount(current);
    const overMarkers = markerOn > markerCap;
    const mag06 = uiCopy('MAG-06', 0, { 当前上限: markerCap }).split('\n');
    const listItem = (marker, isCore) => {
      const active = isCore || marker.equipped !== false;
      const name = marker.name.trim() || (isCore ? '未命名核心标志物' : '未命名标志物');
      const desc = marker.description.replace(/\s+/g, ' ').trim();
      return `<div class="skill-list-item marker-list-item ${marker.id === ui.selectedMarkerId ? 'active' : ''} ${active ? '' : 'is-standby'} has-side">
        <button type="button" class="skill-list-item-main marker-list-item-main" data-action="select-marker" data-id="${esc(marker.id)}" aria-pressed="${marker.id === ui.selectedMarkerId}">
          <div class="skill-item-head"><span class="skill-item-name ${!marker.name.trim() ? 'untitled' : ''}">${esc(name)}</span>${isCore ? '<span class="marker-core-badge">核心</span>' : ''}${marker.quality.trim() ? `<span class="skill-item-type">${esc(marker.quality.trim())}</span>` : ''}</div>
          <div class="marker-list-counts"><span>${skillsGrantedBy(current, isCore ? 'core' : 'marker', marker.id).length} 个给予法术</span><span>${marker.enhancements.length} 条效果</span></div>
          ${desc ? `<div class="skill-item-snippet">${esc(makeSnippet(desc, [], 40))}</div>` : ''}
        </button>
        <div class="skill-list-item-side">${isCore ? `<span class="marker-state-tag core">${esc(mag06[0] || '')}</span>` : `<button type="button" class="marker-equip-toggle ${active ? 'on' : ''}" data-action="toggle-marker-equipped" data-id="${esc(marker.id)}" aria-pressed="${active}" title="${esc(active ? (mag06[1] || '') : (mag06[2] || ''))}">${active ? icon('check') + '已装载' : '装载'}</button>`}</div>
      </div>`;
    };
    const items = [];
    if (settings.magicCore) items.push(listItem(settings.magicCore, true));
    settings.magicMarkers.forEach(marker => items.push(listItem(marker, false)));
    return `<section class="panel skill-core magic-kit-panel" id="magicKitPanel" aria-label="魔法师职业核心：法术基盘与标志物">
      <div class="magic-kit-head">
        <div><p class="panel-kicker">${esc(uiLabel('UI-SK-MAGIC-KIT-KICKER', 'CLASS CORE · 职业核心／法术基盘'))}</p><h2 class="magic-kit-title"><span class="title-icon">${icon('bookmark')}</span>${esc(uiLabel('UI-SK-MAGIC-KIT', '职业核心 · 魔法基盘'))} <small>${esc(uiLabel('UI-SK-MAGIC-KIT-SUB', '法术基盘 · 标志物栏'))}</small><span class="chip ${overMarkers ? 'chip-danger' : 'chip-gold'}">普通已装载 ${markerOn} / ${markerCap}</span></h2>${classSkillLevel(current, '魔法师') < 3 ? `<p class="magic-kit-desc">${esc(uiCopy('MAG-04'))}</p>` : ''}</div>
        <div class="magic-kit-actions"><button type="button" class="btn btn-primary btn-sm" data-action="add-marker-from-raw">${icon('edit')}${esc(uiLabel('UI-SK-PASTE-MARKER-ADD', '粘贴原文添加标志物'))}</button><button type="button" class="btn btn-soft btn-sm" data-action="add-magic-marker">${icon('plus')}${esc(uiLabel('UI-SK-ADD-BLANK-MARKER', '添加空白标志物'))}</button>${settings.magicCore ? '' : `<button type="button" class="btn btn-soft btn-sm" data-action="add-magic-core">${icon('plus')}${esc(uiLabel('UI-SK-ADD-CORE-MARKER', '记录核心标志物'))}</button>`}</div>
      </div>
      ${renderMagicKitLiveSummary(current)}
      <div class="skills-workbench marker-workbench">
        <aside class="skill-list-panel marker-list-panel" aria-label="标志物栏">
          <div class="marker-list-title"><span>${icon('inventory')}${esc(uiLabel('UI-SK-MARKER-LIST-TITLE', '标志物栏'))}</span><small>普通 ${markerOn} / ${markerCap} · 核心 ${settings.magicCore ? 1 : 0}</small></div>
          <div class="skill-list marker-list" id="markerList">${items.join('')}</div>
          <div class="marker-list-foot">${icon('info')}<span>${esc(mag06[3] || '')}</span></div>
        </aside>
        <section class="skill-detail-panel marker-editor-panel" id="markerEditor" aria-label="标志物详情与额外法术">${renderMarkerEditorHTML()}</section>
      </div>
      <details class="magic-core-free-notes"><summary>${icon('edit')}职业核心自由说明（旧备注保留在这里）</summary><textarea class="textarea textarea-auto" data-bind="classCore.description" placeholder="记录法术基盘的形态、底面故事、总体约定或成长记录……">${esc(current.classCore.description)}</textarea></details>
    </section>`;
  }

  function renderMarkerDraftFields(draft) {
    const def = mageSkillDef();
    const meta = [];
    const others = [];
    const placeholders = skillCopyPlaceholders(def);
    const placeholderFor = field => Object.prototype.hasOwnProperty.call(placeholders, field.label || field.key) ? placeholders[field.label || field.key] : (field.placeholder || '');
    def.fields.forEach((field, fieldIndex) => {
      const value = String((draft.fields && draft.fields[field.key]) ?? '');
      const id = `markerDraftField_${fieldIndex}`;
      if (field.role === 'meta' || field.role === 'badge') {
        meta.push(`<div class="skill-structured-field skill-field-${field.role}"><label for="${id}">${esc(field.label || field.key)}</label><input id="${id}" class="input" type="text" data-marker-draft-col="${esc(field.key)}" value="${esc(value)}" placeholder="${esc(placeholderFor(field))}" autocomplete="off"></div>`);
        return;
      }
      if (field.role === 'tags') {
        others.push(`<div class="field skill-tags-field skill-structured-field skill-field-tags"><label class="field-label" for="${id}">${esc(field.label || field.key)} <span class="muted" style="font-weight:500">${esc(uiCopy('FL-01'))}</span></label><input id="${id}" class="input" type="text" data-marker-draft-col="${esc(field.key)}" value="${esc(value)}" placeholder="${esc(placeholderFor(field))}" autocomplete="off"></div>`);
        return;
      }
      const hint = skillFieldHint(field.role);
      others.push(`<div class="field skill-structured-field skill-field-${field.role}"><div class="skill-field-head"><label for="${id}">${esc(field.label || field.key)}</label>${hint ? `<span>${esc(hint)}</span>` : ''}</div><textarea id="${id}" class="textarea textarea-auto skill-field-${field.role}-input" data-marker-draft-col="${esc(field.key)}" placeholder="${esc(placeholderFor(field))}">${esc(value)}</textarea></div>`);
    });
    return `<div class="skill-fields skill-structured-fields marker-draft-fields">
      <div class="field skill-tags-field skill-structured-field"><label class="field-label" for="markerDraftName">法术名称</label><input id="markerDraftName" class="input" type="text" data-marker-draft-name="true" value="${esc(draft.name || '')}" autocomplete="off"></div>
      ${meta.length ? `<div class="skill-meta-grid">${meta.join('')}</div>` : ''}
      ${others.join('')}
    </div>`;
  }

  function renderMarkerOfficialLinkList() {
    const state = ui.markerDialog;
    if (!state || state.kind !== 'link') return '';
    const bound = skillsGrantedBy(current, state.ownerKind, state.markerId);
    const existing = new Set(bound.map(skill => skill.officialSkillId).filter(Boolean));
    const hasReusable = id => current.skills.some(skill => !skill.grantedBy && skill.professionCode === 'mofa' && skill.officialSkillId === id);
    const terms = searchTerms(state.query);
    const items = officialLibrary.items.filter(item => item.professionCode === 'mofa' && terms.every(term => officialSearchHaystack(item).includes(term)));
    if (!items.length) return `<div class="marker-link-empty">${icon('search')}<span>${officialLibrary.items.some(item => item.professionCode === 'mofa') ? '没有匹配的官方魔法师法术，试试更短的关键词。' : '官方技能库里目前没有魔法师法术。'}</span></div>`;
    return items.map(item => {
      const already = existing.has(item.id);
      const reusable = !already && hasReusable(item.id);
      const checked = already || state.selected.includes(item.id);
      return `<label class="marker-link-option ${already ? 'is-existing' : ''} ${checked ? 'is-selected' : ''}" title="${already ? '这个技能已经绑定到当前来源' : reusable ? '已有同源未绑定技能，确认后直接绑定' : '点击勾选或取消'}">
        <input type="checkbox" data-marker-official-id="${esc(item.id)}" ${checked ? 'checked' : ''} ${already ? 'disabled' : ''}>
        <span class="marker-link-tick" aria-hidden="true">${icon('check')}</span>
        <span class="marker-link-copy"><strong>${esc(item.name)}</strong><small>${esc((item.tags || []).slice(0, 5).join(' · ') || '官方魔法')}</small></span>
        <span class="marker-link-state">${already ? '已绑定此来源' : checked ? '已选择' : reusable ? '已有未绑定·直接绑定' : '选择'}</span>
      </label>`;
    }).join('');
  }

  function renderMarkerRawDraftFields(draft, state) {
    const effects = Array.isArray(draft.effects) ? draft.effects : [];
    return `<div class="marker-raw-fields">
      <div class="marker-raw-meta-grid">
        <div class="field"><label for="markerRawName">标志物名称</label><input id="markerRawName" class="input" type="text" data-marker-text="name" value="${esc(draft.name || '')}" placeholder="${esc(copyLine('MD-02', 0))}" autocomplete="off"></div>
        <div class="field"><label for="markerRawQuality">品质 / 等级</label><input id="markerRawQuality" class="input" type="text" data-marker-text="quality" value="${esc(draft.quality || '')}" placeholder="例：蓝 / 紫" autocomplete="off"></div>
      </div>
      <div class="field"><div class="skill-field-head"><label for="markerRawDescription">简介</label><span>${esc(copyLine('MD-02', 1))}</span></div><textarea id="markerRawDescription" class="textarea textarea-auto" data-marker-text="description" placeholder="${esc(copyLine('MD-02', 0))}">${esc(draft.description || '')}</textarea></div>
      <div class="marker-raw-effects-head"><div><h4>${icon('spark')}效果栏 <span class="chip chip-gold">${effects.length} 条</span></h4><p>${esc(copyLine('MD-02', 2))}</p></div><button type="button" class="btn btn-soft btn-sm" data-action="add-marker-raw-effect">${icon('plus')}${esc(uiLabel('UI-SK-MARKER-ADD-EFFECT', '添加一条效果'))}</button></div>
      ${effects.length ? `<div class="marker-raw-effects">${effects.map((effect, index) => {
        const kind = MAGIC_TOOLS.normalizeEnhancementKind(effect.kind);
        return `<div class="marker-raw-effect kind-${esc(kind || 'unset')}">
          <div class="marker-raw-effect-head"><span>效果 ${index + 1}</span><button type="button" class="icon-btn danger" data-action="remove-marker-raw-effect" data-index="${index}" title="${esc(copyLine('MD-02', 7))}" aria-label="删除第 ${index + 1} 条待录入效果">${icon('trash')}</button></div>
          <label class="marker-enh-field"><span>效果类型（必选）</span><select class="select" data-marker-effect-kind="${index}"><option value="" ${kind === '' ? 'selected' : ''}>${esc(copyLine('MD-02', 3))}</option>${MARKER_ENHANCEMENT_KINDS.map(code => `<option value="${code}" ${kind === code ? 'selected' : ''}>${esc(MARKER_ENHANCEMENT_LABELS[code])}</option>`).join('')}</select></label>
          ${kind === 'feature' ? `<label class="marker-enh-field"><span>${esc(copyLine('MD-02', 4))}</span><input class="input" type="text" data-marker-effect-target="${index}" value="${esc(effect.target || '')}" placeholder="${esc(copyLine('MD-02', 5))}" autocomplete="off"></label>` : ''}
          <label class="marker-enh-field"><span>${esc(copyLine('MD-02', 6))}</span><textarea class="textarea textarea-auto" data-marker-effect-text="${index}">${esc(effect.text || '')}</textarea></label>
        </div>`;
      }).join('')}</div>` : `<div class="marker-empty-inline">${icon('info')}<span>${esc(copyLine('MD-02', 8))}</span></div>`}
      ${Array.isArray(draft.warnings) && draft.warnings.length ? `<div class="marker-parse-warnings" role="status">${icon('info')}<div><p>${esc(copyLine('MD-02', 9))}</p></div></div>` : ''}
    </div>`;
  }

  function renderMarkerDialog() {
    const dialog = $('#markerDialog');
    const state = ui.markerDialog;
    if (!dialog) return;
    if (!state) { dialog.innerHTML = ''; return; }
    if (state.kind === 'paste') {
      const draft = state.draft;
      const warnings = Array.isArray(state.warnings) ? state.warnings : [];
      dialog.innerHTML = `<div class="modal-card marker-dialog-card">
        <div class="modal-head"><div><p class="eyebrow">PASTE &amp; PARSE · 技能原文解析</p><h2>${esc(uiLabel('UI-SK-MARKER-PASTE-SPELL-TITLE', '粘贴技能原文，解析成标志物额外法术'))}</h2><p>${esc(copyLine('PD-01', 0))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
        <div class="modal-body marker-parse-body">
          <div class="field"><label for="markerRawPaste">技能原文</label><textarea id="markerRawPaste" class="textarea marker-raw-input" spellcheck="false" placeholder="例：【火球术】&#10;传承、元素、信仰&#10;施法时间：1动作&#10;施法距离：100米&#10;其他条件：无&#10;释放难度：22&#10;持续时间：立即&#10;从你手中或法器顶部凝聚一道火光……">${esc(state.text || '')}</textarea><p class="field-hint">${esc(copyLine('PD-01', 1))}</p></div>
          <div class="marker-dialog-action-row"><button type="button" class="btn btn-primary btn-sm" data-action="parse-marker-raw">${icon('spark')}${draft ? esc(uiLabel('UI-SK-REPARSE-BTN', '重新解析原文')) : esc(uiLabel('UI-SK-PARSE-BTN', '解析原文并预览'))}</button><span class="marker-dialog-tip">${esc(draft ? copyLine('PD-02', 1) : copyLine('PD-02', 0))}</span></div>
          ${draft ? `<section class="marker-parse-preview"><div class="marker-preview-head"><div><p class="panel-kicker">PARSED PREVIEW · 解析预览</p><h3>${icon('scroll')}可编辑的八个法术栏目</h3></div><span class="chip chip-teal">将作为自填法术保存</span></div>
            ${warnings.length ? `<div class="marker-parse-warnings" role="status">${icon('info')}<div><p>${esc(copyLine('PD-02', 3))}</p></div></div>` : `<div class="marker-parse-ok">${icon('check')}<span>${esc(copyLine('PD-02', 2))}</span></div>`}
            ${renderMarkerDraftFields(draft)}
          </section>` : ''}
        </div>
        <div class="modal-foot"><span class="skill-foot-note">${icon('info')}${esc(copyLine('PD-02', 4))}</span><div class="marker-dialog-foot-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button><button type="button" class="btn btn-primary btn-sm" data-action="confirm-marker-parse" ${draft ? '' : 'disabled'}>${icon('plus')}${esc(uiLabel('UI-SK-CONFIRM-MARKER-SPELL', '确认加入标志物额外法术'))}</button></div></div>
      </div>`;
      requestAnimationFrame(() => autoGrowAll(dialog));
      return;
    }
    if (state.kind === 'markerPaste') {
      const markers = Array.isArray(state.markers) ? state.markers : [];
      const draft = state.draft;
      const draftTip = draft
        ? (uiCopy('MD-03', 0, { 标志物数量: markers.length, 名称: draft.name || '未命名标志物', 效果数: (draft.effects || []).length }).split('\n')[1] || '')
        : copyLine('MD-03', 0);
      const markerFootLine = draft ? (uiCopy('MD-02', 0, { 数量: (draft.effects || []).length }).split('\n')[11] || '') : '';
      const candidatePicker = markers.length > 1 ? `<div class="marker-raw-candidates"><label for="markerRawCandidate">${icon('scroll')}${esc(uiCopy('MD-02', 0, { 数量: markers.length }).split('\n')[10] || '')}</label><select id="markerRawCandidate" class="select">${markers.map((marker, index) => `<option value="${index}" ${index === state.index ? 'selected' : ''}>${index + 1}. ${esc(marker.name || '（原文未带名称，可手填）')} · ${marker.effects.length} 条效果</option>`).join('')}</select></div>` : '';
      dialog.innerHTML = `<div class="modal-card marker-dialog-card marker-raw-dialog-card">
        <div class="modal-head"><div><p class="eyebrow">PASTE MARKER · 标志物原文解析</p><h2>${esc(uiLabel('UI-SK-PASTE-MARKER-TITLE', '粘贴标志物原文，自动分出简介与效果栏'))}</h2><p>${esc(copyLine('MD-01', 0))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
        <div class="modal-body marker-parse-body">
          <div class="field"><label for="markerRawMarkerPaste">标志物原文</label><textarea id="markerRawMarkerPaste" class="textarea marker-raw-input" spellcheck="false" placeholder="例：【苍蓝雪景球】&#10;品质：紫&#10;类型：标志物&#10;简介：一只装着冬日小镇的雪景球……&#10;放置效果：&#10;1. 向你的法术列表中添加【苍蓝圣诞的静谧】。&#10;2. 【此地静谧祥和】：……">${esc(state.text || '')}</textarea><p class="field-hint">${esc(copyLine('MD-01', 1))}</p></div>
          <div class="marker-dialog-action-row"><button type="button" class="btn btn-primary btn-sm" data-action="parse-marker-original">${icon('spark')}${draft ? esc(uiLabel('UI-SK-REPARSE-BTN', '重新解析原文')) : esc(uiLabel('UI-SK-PARSE-MARKER-BTN', '解析标志物原文并预览'))}</button><span class="marker-dialog-tip">${esc(draftTip)}</span></div>
          ${draft ? `<section class="marker-parse-preview marker-raw-preview"><div class="marker-preview-head"><div><p class="panel-kicker">MARKER PREVIEW · 标志物解析预览</p><h3>${icon('bookmark')}将写入当前标志物：更新基础信息，追加 ${(draft.effects || []).length} 条效果</h3></div></div>${candidatePicker}${renderMarkerRawDraftFields(draft, state)}</section>` : ''}
        </div>
        <div class="modal-foot"><span class="skill-foot-note">${icon('info')}${esc([markerFootLine, copyLine('MD-02', 12)].filter(Boolean).join(' '))}</span><div class="marker-dialog-foot-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button><button type="button" class="btn btn-primary btn-sm" data-action="confirm-marker-raw" ${draft ? '' : 'disabled'}>${icon('check')}${esc(uiLabel('UI-SK-APPLY-MARKER-RAW', '应用原文到当前标志物'))}</button></div></div>
      </div>`;
      requestAnimationFrame(() => autoGrowAll(dialog));
      return;
    }
    if (state.kind === 'link') {
      const selectedCount = state.selected.length;
      let content;
      if (officialLibrary.error) {
        content = `<div class="marker-link-empty error">${icon('info')}<div><strong>暂时读不到官方技能库</strong><p>${esc(officialLibrary.error)}</p><button type="button" class="btn btn-soft btn-sm" data-action="reload-marker-library">${icon('arrow')}重新读取官方技能库</button></div></div>`;
      } else if (!officialLibrary.loaded) {
        content = `<div class="marker-link-empty">${icon('scroll')}<div><p>${esc(copyLine('MAG-15', 0))}</p></div></div>`;
      } else {
        const mageCount = officialLibrary.items.filter(item => item.professionCode === 'mofa').length;
        content = `<div class="marker-link-search"><span>${icon('search')}<input id="markerOfficialSearch" type="search" placeholder="${esc(copyLine('MAG-15', 2))}" value="${esc(state.query || '')}" autocomplete="off" spellcheck="false" aria-label="搜索要链接的官方魔法师法术"></span><small>${esc(uiCopy('MAG-15', 0, { 数量: mageCount }).split('\n')[1] || '')}</small></div>
          <div class="marker-link-list" id="markerLinkList">${renderMarkerOfficialLinkList()}</div>`;
      }
      const linkFootParts = (uiCopy('MAG-15', 0, { 数量: '\u0001' }).split('\n')[4] || '').split('\u0001');
      dialog.innerHTML = `<div class="modal-card marker-dialog-card">
        <div class="modal-head"><div><p class="eyebrow">FROM OFFICIAL LIBRARY · 从官方技能库添加</p><h2>${esc(uiLabel('UI-SK-LINK-TITLE', '从官方技能库添加一个或多个法术'))}</h2><p>${esc(copyLine('MAG-15', 3))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
        <div class="modal-body marker-link-body">${content}</div>
        <div class="modal-foot"><span class="skill-foot-note">${icon('info')}${esc(linkFootParts[0] || '')}<b id="markerLinkCount">${selectedCount}</b>${esc(linkFootParts[1] || '')}</span><div class="marker-dialog-foot-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button><button type="button" class="btn btn-primary btn-sm" data-action="confirm-marker-link" ${officialLibrary.loaded && selectedCount > 0 ? '' : 'disabled'}>${icon('plus')}${esc(uiLabel('UI-SK-LINK-BTN', '链接所选法术'))}</button></div></div>
      </div>`;
      return;
    }
    if (state.kind === 'edit') {
      const entry = selectedMarkerEntry();
      dialog.innerHTML = `<div class="modal-card modal-wide marker-edit-dialog-card">
        <div class="modal-head"><div><p class="eyebrow">EDIT MARKER · 标志物编辑</p><h2>${esc(entry && entry.kind === 'core' ? uiLabel('UI-SK-MARKER-EDIT-CORE', '编辑核心标志物') : uiLabel('UI-SK-MARKER-EDIT', '编辑标志物'))}</h2><p>从行囊账本打开的标志物编辑器，与技能页共用同一份数据。</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
        <div class="modal-body marker-edit-dialog-body">${entry ? renderMarkerEditorHTML() : `<div class="empty-state compact"><div class="empty-icon">${icon('bookmark')}</div><p>这个标志物已不存在，可能已在其他页面删除。</p></div>`}</div>
        <div class="modal-foot"><span class="skill-foot-note">${icon('check')}修改即时生效并自动保存</span><div class="item-dialog-foot-actions"><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${icon('check')}${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div></div>
      </div>`;
      requestAnimationFrame(() => autoGrowAll(dialog));
      return;
    }
    dialog.innerHTML = '';
  }

  function openMarkerSpellDialog(ownerKind, markerId = '') {
    const binding = grantedByFor(ownerKind, markerId);
    const owner = binding ? grantedSkillOwner(current, { grantedBy: binding }) : null;
    if (!binding || !owner) return;
    ui.markerDialog = { kind: 'paste', ownerKind: owner.kind, markerId: owner.markerId, text: '', draft: null, warnings: [] };
    renderMarkerDialog();
    const dialog = $('#markerDialog');
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => $('#markerRawPaste')?.focus());
  }

  function openMarkerRawDialog(path) {
    const marker = pathGet(current, path);
    if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return;
    ui.markerDialog = { kind: 'markerPaste', path, text: '', markers: [], index: 0, draft: null };
    renderMarkerDialog();
    const dialog = $('#markerDialog');
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => $('#markerRawMarkerPaste')?.focus());
  }

  function openMarkerOfficialDialog(ownerKind, markerId = '') {
    const binding = grantedByFor(ownerKind, markerId);
    const owner = binding ? grantedSkillOwner(current, { grantedBy: binding }) : null;
    if (!binding || !owner) return;
    ui.markerDialog = { kind: 'link', ownerKind: owner.kind, markerId: owner.markerId, query: '', selected: [] };
    renderMarkerDialog();
    const dialog = $('#markerDialog');
    if (!dialog.open) dialog.showModal();
    if (!officialLibrary.loaded && !officialLibrary.loading && !officialLibrary.error) loadOfficialLibrary();
    requestAnimationFrame(() => $('#markerOfficialSearch')?.focus());
  }

  function openMarkerEditDialog(markerId) {
    if (!markerId) return;
    const settings = normalizeSkillSettings(current.skillSettings);
    const exists = (settings.magicCore && settings.magicCore.id === markerId) || settings.magicMarkers.some(marker => marker.id === markerId);
    if (!exists) return;
    ui.selectedMarkerId = markerId;
    ui.markerDialog = { kind: 'edit' };
    renderMarkerDialog();
    const dialog = $('#markerDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  function renderSkillRulesPanel(options = {}) {
    const c = current;
    const clsName = String((c.profile && c.profile.cls) || '');
    const def = SKILL_PROFESSIONS.find(profession => profession.name === clsName) || null;
    const level = classSkillLevel(c, clsName);
    const settings = normalizeSkillSettings(c.skillSettings);
    const derived = computeCharacter(c);
    const costs = derived.skillCosts || analyzeSkillCosts(c);
    const warnings = [];
    if (derived.sp.costExceeded) warnings.push(uiCopy('LD-03', 0, { 需支付: fmt(derived.sp.cost), 支付前上限: fmt(derived.sp.beforeCost) }));
    if (derived.hp.costExceeded) warnings.push(uiCopy('LD-03', 1, { 需支付: fmt(derived.hp.cost), 支付前上限: fmt(derived.hp.beforeCost) }));
    for (const attrDef of ATTR_DEFS) {
      if (derived.attrs[attrDef.key].total < 0) warnings.push(uiCopy('LD-05', 0, { 属性名: attrDef.label, 总值: fmt(derived.attrs[attrDef.key].total) }));
    }
    for (const note of (costs.unknown || [])) warnings.push(uiCopy('LD-06', 0, { 技能名: note.skillName || '未命名技能', 字段名: note.field, 片段: note.parts.join('、') }));
    let title = '职业技能栏位与代价';
    let body = '';
    if (!def) {
      body = `<p class="class-core-formula">${esc(clsName ? (uiCopy('LD-01', 0, { 职业名: clsName }).split('\n')[1] || '') : (uiCopy('LD-01', 0).split('\n')[0] || ''))}</p>`;
    } else if (def.code === 'wuzhe') {
      title = '武者 · 武技携带';
      const limit = equipCapacityFor(c, 'wuzhe');
      const active = countEquippedSkills(c, 'wuzhe');
      const known = countSkillsByProfession(c, 'wuzhe');
      const over = active > limit;
      if (over) warnings.push(uiCopy('LD-07', 0, { 已装配: active, 上限: limit }));
      body = `<div class="smp-line"><strong class="smp-figure ${over ? 'over' : ''}">已装配 ${active} / ${limit}</strong><span class="smp-note">已学习 ${known} 项 · 武者等级 ${level}</span></div>
        <div class="smp-meter ${over ? 'over' : ''}"><span style="width:${limit > 0 ? Math.min(100, active / limit * 100) : (active > 0 ? 100 : 0)}%"></span></div>`;
    } else if (def.code === 'mofa') {
      title = '魔法师 · 法术位与基盘';
      const base = getMagicBase(settings);
      const limit = equipCapacityFor(c, 'mofa');
      const bonus = magicBonusFor(c);
      const manual = magicBonusIsManual(c);
      const active = countEquippedSkills(c, 'mofa');
      const known = countSkillsByProfession(c, 'mofa');
      const over = active > limit;
      const markerCap = magicMarkerCapacityFor(c);
      const markerCount = equippedMarkerCount(c);
      const overMarkers = markerCount > markerCap;
      const allExtras = ((c && c.skills) || []).filter(skill => grantedSkillOwner(c, skill)).length;
      const activeExtras = ((c && c.skills) || []).filter(skill => { const owner = grantedSkillOwner(c, skill); return owner && owner.ownerActive; }).length;
      if (over) warnings.push(uiCopy('LD-08', 0, { 已装配: active, 上限: limit }));
      if (overMarkers) warnings.push(uiCopy('LD-09', 0, { 已装载: markerCount, 上限: markerCap }));
      const bonusStepper = `<span class="smp-stepper magic-bonus-stepper" title="法术位加值可自行填写，不再固定为底板预设值"><button type="button" class="smp-step" data-action="adjust-magic-bonus" data-delta="-1" title="减少法术位加值" aria-label="减少法术位加值" ${bonus <= 0 ? 'disabled' : ''}>−</button><label class="smp-bonus-field" for="magicBonusInput"><span>法术位加值</span><input id="magicBonusInput" class="smp-bonus-input" type="number" min="0" max="99" step="1" inputmode="numeric" value="${esc(bonus)}" aria-label="法术基盘提供的额外法术位加值，0 到 99"><small>点</small></label><button type="button" class="smp-step" data-action="adjust-magic-bonus" data-delta="1" title="增加法术位加值" aria-label="增加法术位加值" ${bonus >= 99 ? 'disabled' : ''}>＋</button></span>`;
      body = `<div class="smp-line"><strong class="smp-figure ${over ? 'over' : ''}">已装配 ${active} / ${limit} 法术位</strong>${bonusStepper}<span class="smp-note">已学习 ${known} 项 · 等级 ${level} + 加值 ${bonus} = ${limit} · ${manual ? '手动加值' : `预设加值（${esc(base.label)}）`}</span></div>
        <div class="smp-meter ${over ? 'over' : ''}"><span style="width:${limit > 0 ? Math.min(100, active / limit * 100) : (active > 0 ? 100 : 0)}%"></span></div>
        <div class="smp-choice-row"><span class="smp-choice-label">法术基盘底板</span><div class="smp-choices">${MAGIC_BASES.map(magicBase => `<button type="button" class="smp-choice ${settings.magicBase === magicBase.code ? 'active' : ''}" data-action="set-magic-base" data-code="${esc(magicBase.code)}" title="${esc(magicBase.note || '')}" aria-pressed="${settings.magicBase === magicBase.code}">${esc(magicBase.label)}</button>`).join('')}</div></div>
        <div class="smp-subline"><span>${icon('bookmark')} 基盘标志物：普通已装载 <b>${markerCount} / ${markerCap}</b>${overMarkers ? '（超限）' : ''} · 核心标志物 ${settings.magicCore ? '已记录' : '未记录'} · 额外法术 ${allExtras} 项（当前生效 ${activeExtras} 项，不占法术位）</span></div>`;
    } else if (def.code === 'keji') {
      title = '科技战士 · 预存序列终端';
      const limit = equipCapacityFor(c, 'keji');
      const active = countEquippedSkills(c, 'keji');
      const known = countSkillsByProfession(c, 'keji');
      const over = active > limit;
      const minLevel = Number(TERMINAL_MECH.minLevel) || 2;
      const hasTerminal = level >= minLevel;
      if (over) warnings.push(uiCopy('LD-10', 0, { 已装配: active, 上限: limit }));
      const stepper = hasTerminal ? `<span class="smp-stepper"><button type="button" class="smp-step" data-action="adjust-terminal-slots" data-delta="-1" title="减少终端栏位" aria-label="减少终端栏位" ${limit <= 0 ? 'disabled' : ''}>−</button><span class="smp-step-value">终端栏位 ${limit}</span><button type="button" class="smp-step" data-action="adjust-terminal-slots" data-delta="1" title="增加终端栏位（更高级终端）" aria-label="增加终端栏位" ${limit >= 99 ? 'disabled' : ''}>＋</button></span>` : '';
      body = `<div class="smp-line"><strong class="smp-figure ${over ? 'over' : ''}">已装配 ${active} / ${limit}</strong>${stepper}<span class="smp-note">已学习 ${known} 项 · 科技战士等级 ${level}</span></div>
        <div class="smp-meter ${over ? 'over' : ''}"><span style="width:${limit > 0 ? Math.min(100, active / limit * 100) : (active > 0 ? 100 : 0)}%"></span></div>`;
    } else if (def.code === 'yineng') {
      title = '异能者 · 专属灵术与通用灵术';
      const cap = equipCapacityFor(c, 'yineng', 'general');
      const exclusiveLimit = equipCapacityFor(c, 'yineng', 'exclusive');
      const exclusiveOwned = exclusiveCountFor(c);
      const generalKnown = countSkillsByProfession(c, 'yineng', 'general');
      const generalActive = countEquippedSkills(c, 'yineng', 'general');
      const overGeneral = generalActive > cap;
      const overExclusive = exclusiveOwned > exclusiveLimit;
      if (overGeneral) warnings.push(uiCopy('LD-11', 0, { 已生效: generalActive, 上限: cap, 等级: level }));
      if (overExclusive) warnings.push(uiCopy('LD-12', 0, { 已持有: exclusiveOwned, 上限: exclusiveLimit }));
      body = `<div class="smp-line"><strong class="smp-figure ${overGeneral ? 'over' : ''}">通用灵术生效 ${generalActive} / ${cap}</strong><span class="smp-note">已掌握通用 ${generalKnown} 项 · 专属灵术持有 ${exclusiveOwned} / ${exclusiveLimit}</span></div>
        <div class="smp-meter ${overGeneral ? 'over' : ''}"><span style="width:${cap > 0 ? Math.min(100, generalActive / cap * 100) : (generalActive > 0 ? 100 : 0)}%"></span></div>
        <div class="smp-subline"><span class="skill-state-tag state-exclusive">专属 · 持有 ${exclusiveOwned} / ${exclusiveLimit}</span><span>${esc(copyLine('LD-23', 2))}</span></div>`;
    } else if (def.code === 'qiyue') {
      title = '契约人 · 契约书与代偿';
      const known = countSkillsByProfession(c, 'qiyue');
      const attrText = Object.entries(costs.attributePenalties || {}).filter(([, value]) => value > 0).map(([key, value]) => `${ATTR_LABEL[key] || key} −${fmt(value)}`).join('、');
      body = `<div class="smp-line"><strong class="smp-figure">已学 ${known} 册 · 代偿已真实扣除</strong><span class="smp-note">契约人等级 ${level} · 技能数量不设硬上限 · 能不能继续学由可承受的代价决定</span></div>
        <div class="smp-subline"><span>当前契约书直接扣减：精神上限 −${fmt(costs.groups.contract.sp)} · 生命上限 −${fmt(costs.groups.contract.hp)}${attrText ? ' · 属性代价：' + esc(attrText) : ''}</span></div>`;
    } else if (def.code === 'miqi') {
      title = '秘器师 · 铸造魂力';
      const known = countSkillsByProfession(c, 'miqi');
      const forge = costs.groups.forge;
      const over = derived.sp.costExceeded || derived.hp.costExceeded;
      const attrText = Object.entries(costs.attributePenalties || {}).filter(([, value]) => value > 0).map(([key, value]) => `${ATTR_LABEL[key] || key} −${fmt(value)}`).join('、');
      body = `<div class="smp-line"><strong class="smp-figure ${over ? 'over' : ''}">铸造魂力已投入 ${fmt(forge.sp)}</strong><span class="smp-note">已掌握魂技 ${known} 项 · 精神力上限扣减后可用 ${fmt(derived.sp.total)}</span></div>
        <div class="smp-meter ${over ? 'over' : ''}"><span style="width:${derived.sp.beforeCost > 0 ? Math.min(100, costs.sp / derived.sp.beforeCost * 100) : (costs.sp > 0 ? 100 : 0)}%"></span></div>
        <div class="smp-subline"><span>精神上限：${fmt(derived.sp.beforeCost)} − 直接代价 ${fmt(costs.sp)} = ${fmt(derived.sp.total)}${costs.hp > 0 ? ` · 生命上限 −${fmt(costs.hp)}` : ''}${attrText ? ' · 属性代价：' + esc(attrText) : ''}</span></div>`;
    }
    if (!def && clsName === '超级使用者') {
      title = '超级使用者 · 职业核心装备';
      body = `<p class="class-core-formula">超级使用者从武者、魔法师、科技战士、异能者、契约人、秘器师各选 1 项初始物品；专属作战装甲达到 5 级后记录，下方可直接编辑。</p>`;
    }
    const warningHtml = warnings.length ? `<div class="smp-warning class-core-alert" role="alert">${icon('info')}<div>${warnings.map(warning => `<p>${esc(warning)}</p>`).join('')}</div></div>` : '';
    let guidanceHtml = '';
    if (def) {
      const help = (id, vars = {}, index = 0) => helpDetails(id, { index, vars, className: 'ui-help-inline class-core-help', title: '查看职业规则说明' });
      if (def.code === 'wuzhe') guidanceHtml = help('LD-13', { 上限: equipCapacityFor(c, 'wuzhe') });
      else if (def.code === 'mofa') guidanceHtml = `<p class="class-core-formula">${esc(uiCopy('MAG-03', 0))}</p>${help('MAG-03', {}, 1)}${help('MAG-01')}`;
      else if (def.code === 'keji') {
        const minLevel = Number(TERMINAL_MECH.minLevel) || 2;
        guidanceHtml = help('LD-20', { 解锁等级: minLevel, 默认栏位: TERMINAL_MECH.defaultSlots, 等级: level }, level >= minLevel ? 0 : 1);
      }
      else if (def.code === 'yineng') guidanceHtml = help('LD-23', { 专属上限: equipCapacityFor(c, 'yineng', 'exclusive'), 通用上限: equipCapacityFor(c, 'yineng', 'general') });
      else if (def.code === 'qiyue') guidanceHtml = `${help('LD-28')}${help('LD-30')}`;
      else if (def.code === 'miqi') guidanceHtml = help('LD-35');
    }
    let classGearHtml = '';
    if (clsName === '科技战士') classGearHtml = renderTerminalGearCard({ open: true, context: 'skills' });
    else if (clsName === '秘器师') classGearHtml = renderSpiritGearCards({ open: true, context: 'skills' });
    else if (clsName === '超级使用者') classGearHtml = renderPowerArmorGearCard({ open: true, context: 'skills' });
    const gearDatalist = classGearHtml ? itemQualityDatalistHtml() : '';
    const rulesBody = `<div class="class-core-rules"><div class="smp-head"><div><p class="panel-kicker">CLASS CORE · 职业核心</p><h3 class="panel-title">${esc(title)}${def ? `<span class="skill-type-badge smp-badge">${esc(def.name)} · ${esc(def.skillType)}</span>` : ''}</h3></div></div><div class="smp-body">${body}${renderSkillBonusSummary(c)}${classGearHtml}${gearDatalist}</div>${guidanceHtml ? `<div class="class-core-guidance">${guidanceHtml}</div>` : ''}</div>`;
    if (options.warningsOnly) return warningHtml;
    if (options.embedded) return rulesBody;
    const coreName = current.profile && current.profile.cls && CLASS_BY_NAME[current.profile.cls] ? CLASS_BY_NAME[current.profile.cls].coreName : '';
    const coreField = `<div class="class-core-free"><textarea class="textarea textarea-auto" data-bind="classCore.description" aria-label="职业核心自由说明" placeholder="${esc(uiCopy('CC-02', coreName ? 0 : 1, { 核心名: coreName }))}">${esc(current.classCore.description || '')}</textarea>${helpDetails('CC-01', { className: 'ui-help-inline ui-help-free', title: '查看职业核心说明' })}</div>`;
    if (options.alwaysOpen) {
      return `${warningHtml}<section class="panel class-core class-core-expanded" data-class-core aria-label="职业核心">
        <div class="class-core-summary class-core-summary-static"><span class="class-core-mark">${icon('bookmark')}</span><span class="class-core-heading">${esc(uiLabel('UI-SK-CORE-TITLE', '职业核心'))}${coreName ? ' · ' + esc(coreName) : ''}</span><span class="class-core-current">${esc(title)}</span></div>
        <div class="class-core-body">${rulesBody}${coreField}</div>
      </section>`;
    }
    return `${warningHtml}<details class="panel class-core" id="classCorePanel" data-class-core ${ui.classCoreOpen ? 'open' : ''}>
      <summary class="class-core-summary"><span class="class-core-mark">${icon('bookmark')}</span><span class="class-core-heading">${esc(uiLabel('UI-SK-CORE-TITLE', '职业核心'))}${coreName ? ' · ' + esc(coreName) : ''}</span><span class="class-core-current">${esc(title)}</span><span class="class-core-chevron" aria-hidden="true">${icon('chevron')}</span></summary>
      <div class="class-core-body">${rulesBody}${coreField}</div>
    </details>`;
  }

  function renderSkills() {
    ensureSkillSelection(true);
    const visible = getVisibleSkills();
    const has = getUnifiedSpellRows().length;
    const clsMeta = CLASS_BY_NAME[current.profile.cls] || null;
    const coreName = clsMeta ? clsMeta.coreName : '';
    const skillList = renderSkillListHTML(visible);
    const pane = ui.mobilePane && ui.mobilePane.skills === 'detail' ? 'detail' : 'list';
    const detail = mobileDetailBar('skills', currentSkillDetailName()) + renderSkillDetailHTML();
    const countText = ui.skillQuery.trim() || (ui.skillFilter && ui.skillFilter !== 'all')
      ? `找到 <strong>${visible.length}</strong> 项${has ? ` / 共 ${has} 项` : ''}`
      : `共 <strong>${has}</strong> 项技能`;
    const terms = searchTerms(ui.skillQuery);
    const isMage = Boolean(current.profile && current.profile.cls === '魔法师');
    const activeTab = ui.skillsTab === 'core' ? 'core' : 'list';
    const warningsHtml = renderSkillRulesPanel({ warningsOnly: true });
    const coreCount = isMage ? `${equippedMarkerCount(current)}/${magicMarkerCapacityFor(current)}` : '';
    const tabsHtml = `<div class="skills-tabs" role="tablist" aria-label="技能页分页">
      <button type="button" class="skills-tab ${activeTab === 'list' ? 'is-active' : ''}" role="tab" aria-selected="${activeTab === 'list'}" data-action="switch-skills-tab" data-tab="list">${icon('skills')}<span class="skills-tab-label">技能列表</span><em class="skills-tab-count">${has} 项</em></button>
      <button type="button" class="skills-tab ${activeTab === 'core' ? 'is-active' : ''}" role="tab" aria-selected="${activeTab === 'core'}" data-action="switch-skills-tab" data-tab="core">${icon('bookmark')}<span class="skills-tab-label">职业核心${coreName ? ' · ' + esc(coreName) : ''}</span>${coreCount ? `<em class="skills-tab-count">${esc(coreCount)}</em>` : ''}${warningsHtml ? '<span class="skills-tab-warn" title="存在待处理规则提醒">!</span>' : ''}</button>
    </div>`;
    const listPage = `${warningsHtml}<div class="skills-workbench mobile-pane-${pane}">
        <aside class="skill-list-panel" aria-label="技能列表与搜索">
          <div class="skill-search">${icon('search')}<input id="skillSearch" type="search" placeholder="${esc(uiCopy('PG-02'))}" value="${esc(ui.skillQuery)}" aria-label="搜索技能" autocomplete="off" spellcheck="false" autofocus><button type="button" class="search-clear" id="skillSearchClear" data-action="clear-skill-search" aria-label="清除搜索与筛选" ${ui.skillQuery || (ui.skillFilter && ui.skillFilter !== 'all') ? '' : 'hidden'}>${icon('close')}</button><kbd>Ctrl K</kbd></div>
          <div class="skill-filter-scroll" id="skillFilters" role="group" aria-label="按收藏或标签筛选">${renderSkillFilters()}</div>
          <div class="skill-result-meta"><span id="skillCount">${countText}</span><span class="meta-hint" id="skillMetaHint">${esc(terms.length > 1 ? uiCopy('PG-03', 1, { 关键词数量: terms.length }) : uiCopy('PG-03', 0))}</span></div>
          <div class="skill-list" id="skillList" aria-live="polite">${skillList}</div>
        </aside>
        <section class="skill-detail-panel" id="skillDetail" aria-label="技能详情">${detail}</section>
      </div>`;
    const corePage = isMage
      ? `<div class="skills-core-page" data-class-core>${renderSkillRulesPanel({ embedded: true })}${renderMagicKitPanel()}</div>`
      : `<div class="skills-core-page" data-class-core>${renderSkillRulesPanel({ alwaysOpen: true })}</div>`;
    return `<section class="page page-skills">
      ${pageHead(uiLabel('UI-SK-PAGE-EYEBROW', 'SKILL LIST'), uiLabel('UI-SK-PAGE-TITLE', '技能列表'), 'PG-01', `<button type="button" class="btn btn-primary" data-action="add-skill">${icon('plus')}${esc(uiLabel('UI-SK-ADD', '添加技能'))}</button>`)}
      ${tabsHtml}
      ${activeTab === 'core' ? corePage : listPage}
    </section>`;
  }

  // ------------------------------------------------------------------------
  // Official skill library (read-only catalog served by the backend)
  // ------------------------------------------------------------------------

  function officialSkillType(item) {
    const def = getSkillProfession(item && item.professionCode);
    return (item && item.skillType) || (def ? def.skillType : '');
  }

  function officialSkillFieldText(item, field) {
    return String((item && item.fields && item.fields[field.key]) || '').trim();
  }

  function officialSkillPreviewText(item, def) {
    if (!def) return String(item.rawText || item.effect || '');
    for (const role of ['description', 'effect']) {
      for (const field of def.fields) {
        if (field.role === role) {
          const value = officialSkillFieldText(item, field);
          if (value) return value;
        }
      }
    }
    return def.fields.map(field => officialSkillFieldText(item, field)).find(Boolean) || '';
  }

  // 界面文案中的多行定稿是一个 block；这里按行取出并填充变量，供局部提示与就地 `?` 帮助使用。
  function uiCopyLine(id, line = 0, vars = {}, index = 0) {
    return uiCopy(id, index, vars).split('\n')[line] || '';
  }

  function uiLineHelp(id, line = 0, { index = 0, className = '', label = '?', title = '查看说明', vars = {} } = {}) {
    const value = uiCopyLine(id, line, vars, index);
    if (!value) return '';
    return `<details class="ui-help ${className}"><summary aria-label="${esc(title)}" title="${esc(title)}">${esc(label)}</summary><div class="ui-help-panel">${esc(value).replace(/\n/g, '<br>')}</div></details>`;
  }

  function renderOfficialSkillFields(item, def, terms) {
    const meta = [];
    const body = [];
    def.fields.forEach(field => {
      const value = officialSkillFieldText(item, field);
      if (!value) return;
      if (field.role === 'tags' || field.role === 'badge') return;
      if (field.role === 'meta') {
        meta.push({ label: field.label || field.key, value });
        return;
      }
      const label = field.label || field.key;
      if (field.role === 'description') {
        body.push(`<section class="item-copy-section skill-desc-section"><h3>${icon('scroll')}${esc(label)}</h3><p>${highlight(value, terms)}</p></section>`);
      } else if (field.role === 'notes') {
        body.push(`<section class="item-copy-section skill-note-section"><h3>${icon('bookmark')}${esc(label)}</h3><p>${highlight(value, terms)}</p></section>`);
      } else {
        body.push(`<section class="item-copy-section item-effect-section skill-effect-section"><h3>${icon('spark')}${esc(label)}</h3><div class="item-effect-text">${highlight(value, terms)}</div></section>`);
      }
    });
    const metaHtml = meta.length ? `<dl class="item-spec-grid skill-spec-grid">${meta.map(cell => `<div><dt>${esc(cell.label)}</dt><dd>${highlight(cell.value, terms)}</dd></div>`).join('')}</dl>` : '';
    const emptyText = uiCopyLine('SK-02', 6);
    return `<div class="skill-structured-detail">${metaHtml + body.join('') || (emptyText ? `<div class="library-effect">${esc(emptyText)}</div>` : '')}</div>`;
  }

  function officialSearchHaystack(item) {
    const def = getSkillProfession(item.professionCode);
    const fields = item.fields && typeof item.fields === 'object' ? item.fields : {};
    const fieldValues = def ? def.fields.map(field => fields[field.key] || '') : Object.values(fields).map(value => String(value ?? ''));
    return [item.name, item.profession || '', officialSkillType(item), def ? def.name : '', ...(item.tags || []), ...fieldValues].join('\n').toLowerCase();
  }

  function getVisibleOfficialSkills() {
    const terms = searchTerms(ui.libraryQuery);
    const profession = ui.libraryProfession || 'all';
    return officialLibrary.items.filter(item => {
      if (profession !== 'all' && item.professionCode !== profession) return false;
      if (!terms.length) return true;
      const haystack = officialSearchHaystack(item);
      return terms.every(term => haystack.includes(term));
    });
  }

  function isOfficialSkillAdded(id) {
    return current.skills.some(skill => skill.officialSkillId === id);
  }

  function ensureOfficialSelection(preferVisible = true) {
    const exists = officialLibrary.items.some(item => item.id === ui.librarySelectedId);
    if (exists && !preferVisible) return;
    const visible = getVisibleOfficialSkills();
    if (!exists) ui.librarySelectedId = visible.length ? visible[0].id : null;
    else if (preferVisible && !visible.some(item => item.id === ui.librarySelectedId)) ui.librarySelectedId = visible.length ? visible[0].id : null;
  }

  async function loadOfficialLibrary(force = false) {
    if (officialLibrary.loading) return;
    officialLibrary.loading = true;
    officialLibrary.error = null;
    if (force) officialLibrary.loaded = false;
    if (activeRoute === 'library') renderRoute({ keepScroll: true });
    try {
      const metaResponse = await apiRequest('/official-skills/meta');
      const items = [];
      let offset = 0;
      let total = 0;
      for (let page = 0; page < 20; page += 1) {
        const response = await apiRequest(`/official-skills?limit=200&offset=${offset}`);
        total = response.total;
        items.push(...response.items);
        offset += response.items.length;
        if (!response.items.length || offset >= total) break;
      }
      officialLibrary.items = items;
      officialLibrary.meta = metaResponse.meta;
      officialLibrary.loaded = true;
      if (activeRoute === 'library') {
        ensureOfficialSelection(true);
        renderRoute({ keepScroll: true });
      }
    } catch (error) {
      officialLibrary.error = error && error.message ? error.message : '无法读取官方技能库';
      officialLibrary.loaded = false;
      if (activeRoute === 'library') renderRoute({ keepScroll: true });
    } finally {
      officialLibrary.loading = false;
      if (ui.markerDialog && ui.markerDialog.kind === 'link') renderMarkerDialog();
      refreshLive();
    }
  }

  function renderLibraryFilters() {
    const active = ui.libraryProfession || 'all';
    const professions = (officialLibrary.meta && officialLibrary.meta.professions ? officialLibrary.meta.professions : []).filter(p => p.count > 0);
    return [
      `<button type="button" class="filter-chip ${active === 'all' ? 'active' : ''}" data-action="set-library-profession" data-profession="all">${esc(uiLabel('UI-CAT-FILTER-ALL-SKILLS', '全部职业'))} <span class="filter-count">${officialLibrary.items.length}</span></button>`,
      ...professions.map(p => {
        const label = p.skillType ? `${p.name} · ${p.skillType}` : p.name;
        return `<button type="button" class="filter-chip ${active === p.code ? 'active' : ''}" data-action="set-library-profession" data-profession="${esc(p.code)}" title="${esc(label)}">${esc(label)} <span class="filter-count">${p.count}</span></button>`;
      }),
    ].join('');
  }

  function renderLibraryListHTML(visible) {
    if (!officialLibrary.items.length) {
      const emptyLibrary = uiCopyLine('SK-02', 2);
      return emptyLibrary ? `<div class="skill-empty-list">${esc(emptyLibrary)}</div>` : '';
    }
    if (!visible.length) {
      const noMatch = uiCopyLine('SK-02', 3);
      return `<div class="skill-empty-list">${noMatch ? `<span>${esc(noMatch)}</span>` : ''}<div><button type="button" class="btn btn-soft btn-sm" data-action="reset-library-search">${esc(uiLabel('UI-CAT-CLEAR-FILTER', '清除搜索与筛选'))}</button></div></div>`;
    }
    const terms = searchTerms(ui.libraryQuery);
    return visible.map(item => {
      const added = isOfficialSkillAdded(item.id);
      const selected = item.id === ui.librarySelectedId;
      const def = getSkillProfession(item.professionCode);
      const skillType = officialSkillType(item);
      const rawSnippet = makeSnippet(officialSkillPreviewText(item, def), terms, 32);
      return `<div class="library-row ${selected ? 'active' : ''}">
        <button type="button" class="library-row-main" data-action="select-official-skill" data-id="${esc(item.id)}" aria-pressed="${selected}">
          <span class="library-row-top"><span class="library-row-name" title="${esc(item.name)}">${highlight(item.name, terms)}</span><span class="library-row-prof">${esc(item.profession)}${skillType ? ' · ' + esc(skillType) : ''}</span></span>
          <span class="library-row-snippet">${highlight(rawSnippet, terms)}</span>
        </button>
        <button type="button" class="library-row-add ${added ? 'added' : ''}" data-action="adopt-official-skill" data-id="${esc(item.id)}" ${added ? 'disabled' : ''} aria-label="${added ? esc(uiLabel('UI-CAT-SKILL-ADDED-TITLE', '已在当前角色技能表中')) : '把' + esc(item.name) + esc(uiLabel('UI-CAT-SKILL-ADD-TITLE', '加入当前角色技能表'))}" title="${added ? esc(uiLabel('UI-CAT-SKILL-ADDED-TITLE', '已在当前角色技能表中')) : esc(uiLabel('UI-CAT-SKILL-ADD-TITLE', '加入当前角色技能表'))}">${added ? icon('check') : icon('plus')}</button>
      </div>`;
    }).join('');
  }

  function renderLibraryDetailHTML() {
    const item = officialLibrary.items.find(entry => entry.id === ui.librarySelectedId) || null;
    // 空库与无匹配的说明只保留在列表一侧，这里不再重复一段空态文案。
    if (!item) return '';
    const added = isOfficialSkillAdded(item.id);
    const terms = searchTerms(ui.libraryQuery);
    const characterName = current.profile.name.trim() || '未命名角色';
    const def = getSkillProfession(item.professionCode);
    const skillType = officialSkillType(item);
    const badges = [];
    if (def) {
      const badgeField = def.fields.find(field => field.role === 'badge');
      const badgeValue = badgeField ? officialSkillFieldText(item, badgeField) : '';
      if (badgeValue) badges.push(`<span class="chip chip-gold">${esc(badgeField.label || '品质')}：${highlight(badgeValue, terms)}</span>`);
    }
    const tags = def ? splitTags(officialSkillFieldText(item, def.fields.find(field => field.role === 'tags') || { key: '' })) : (item.tags || []);
    const detailFields = def ? renderOfficialSkillFields(item, def, terms) : `<div class="library-effect">${highlight(item.rawText || item.effect || '', terms)}</div>`;
    return `<div class="library-detail-inner">
      <div class="library-detail-top"><div><p class="eyebrow">OFFICIAL ${esc(skillType || 'SKILL')} · ${esc(item.profession)}</p><h2>${highlight(item.name, terms)}</h2></div><span class="chip chip-gold">${icon('scroll')} 官方技能</span></div>
      <div class="chips-row library-detail-tags"><span class="chip chip-teal">${esc(item.profession)}${skillType ? ' · ' + esc(skillType) : ''}</span>${badges.join('')}${tags.map(tag => `<span class="chip">${highlight(tag, terms)}</span>`).join('')}</div>
      <div class="library-origin">${icon('info')}<span>来源</span>${uiLineHelp('SK-02', 4, { vars: { 来源子表: item.source.sheetName || item.profession, 行号: item.source.row || '—' }, className: 'ui-help-inline', title: '查看来源与栏目说明' })}</div>
      ${detailFields}
      <div class="library-detail-foot">
        ${uiLineHelp('SK-02', 5, { vars: { 角色名: characterName, 技能类型: skillType || '技能' }, className: 'ui-help-inline', title: '查看加入与更新说明' })}
        <button type="button" class="btn ${added ? 'btn-soft' : 'btn-primary'} btn-lg library-adopt-btn" data-action="adopt-official-skill" data-id="${esc(item.id)}" ${added ? 'disabled' : ''}>${added ? icon('check') + esc(uiLabel('UI-CAT-SKILL-ADDED', '已在当前角色技能表')) : icon('plus') + esc(uiLabel('UI-CAT-SKILL-ADD', '加入我的技能表'))}</button>
      </div>
    </div>`;
  }

  function updateLibraryResultMeta(visible) {
    const meta = $('#libraryCount');
    if (!meta) return;
    const total = officialLibrary.items.length;
    meta.innerHTML = ui.libraryQuery.trim() || (ui.libraryProfession && ui.libraryProfession !== 'all')
      ? `找到 <strong>${visible.length}</strong> 项 / 共 ${total} 项`
      : `共 <strong>${total}</strong> 项技能`;
    // 搜索范围与多关键词规则固定在 #libraryMetaHint 的行内 `?` 帮助中，这里不再改写。
  }

  function refreshLibraryFiltersOnly() {
    const wrap = $('#libraryFilters');
    if (wrap) wrap.innerHTML = renderLibraryFilters();
  }

  function refreshLibraryListOnly() {
    const list = $('#libraryList');
    if (!list) return;
    const visible = getVisibleOfficialSkills();
    list.innerHTML = renderLibraryListHTML(visible);
    updateLibraryResultMeta(visible);
    refreshLibraryFiltersOnly();
  }

  function refreshLibraryDetailOnly() {
    const detail = $('#libraryDetail');
    if (detail) detail.innerHTML = mobileDetailBar('library', currentLibraryDetailName()) + renderLibraryDetailHTML();
  }

  function updateLibraryResults(preferVisible = true) {
    if (preferVisible) ensureOfficialSelection(true);
    refreshLibraryListOnly();
    refreshLibraryDetailOnly();
  }

  function resetLibrarySearch() {
    ui.libraryQuery = '';
    ui.libraryProfession = 'all';
    const input = $('#librarySearch');
    if (input) input.value = '';
    const clear = $('#librarySearchClear');
    if (clear) clear.hidden = true;
    if ($('#libraryList')) updateLibraryResults(true);
    else renderRoute({ keepScroll: true });
  }

  function renderOfficialLibrary() {
    const head = pageHead(uiLabel('UI-CAT-SKILL-EYEBROW', 'OFFICIAL CODEX · 在线技能表快照'), uiLabel('UI-CAT-SKILL-TITLE', '官方技能库'), 'SK-01');
    const offlineBanner = renderCloudOfflineBanner('reload-library', '重新连接');
    if (officialLibrary.error) {
      return `<section class="page page-library">${head}${offlineBanner}${renderCloudStatePanel({
        variant: 'error',
        iconName: 'scroll',
        title: uiLabel('UI-CAT-ERROR-SKILL', '暂时读不到官方技能库'),
        message: officialLibrary.error,
        retryAction: 'reload-library',
        retryLabel: uiLabel('UI-CAT-RELOAD-SKILL', '重新读取'),
      })}</section>`;
    }
    if (!officialLibrary.loaded) {
      return `<section class="page page-library">${head}${offlineBanner}${renderCloudSkeleton('catalog')}</section>`;
    }
    ensureOfficialSelection(true);
    const visible = getVisibleOfficialSkills();
    const total = officialLibrary.items.length;
    const meta = officialLibrary.meta || {};
    const syncTime = meta.syncedAt ? formatWhen(Date.parse(meta.syncedAt)) : '';
    const actions = `<span class="chip chip-teal">${icon('check')} 后端已同步 ${total} 项</span><button type="button" class="btn btn-soft" data-action="sync-cloud-catalog" ${ui.cloud.syncBusy ? 'disabled' : ''}>${icon('cloud')}${esc(uiLabel('UI-CAT-SYNC-CLOUD', '从云端同步'))}</button><button type="button" class="btn btn-ghost" data-action="reload-library">${icon('search')}${esc(uiLabel('UI-CAT-REFRESH-SKILL', '刷新技能库'))}</button>`;
    const fullHead = pageHead(uiLabel('UI-CAT-SKILL-EYEBROW', 'OFFICIAL CODEX · 在线技能表快照'), uiLabel('UI-CAT-SKILL-TITLE', '官方技能库'), 'SK-01', actions);
    const countText = ui.libraryQuery.trim() || (ui.libraryProfession && ui.libraryProfession !== 'all') ? `找到 <strong>${visible.length}</strong> 项 / 共 ${total} 项` : `共 <strong>${total}</strong> 项技能`;
    const searchHelp = uiLineHelp('SK-02', 1, { className: 'ui-help-inline', title: '查看搜索说明' });
    const pane = ui.mobilePane && ui.mobilePane.library === 'detail' ? 'detail' : 'list';
    return `<section class="page page-library">
      ${fullHead}
      ${offlineBanner}
      <div class="library-sync-note">${icon('info')}<span>数据库快照生成于 ${esc(meta.generatedAt ? meta.generatedAt.slice(0, 10) : '未知')}${syncTime ? ' · 后端同步于 ' + esc(syncTime) : ''}${meta.contentSha256 ? ' · 内容指纹 ' + esc(meta.contentSha256.slice(0, 12)) : ''}。正在使用当前角色：<strong>${esc(current.profile.name.trim() || '未命名角色')}</strong>。</span></div>
      ${cloudCatalogSyncStatusHtml()}
      <div class="skills-workbench library-workbench mobile-pane-${pane}">
        <aside class="skill-list-panel library-list-panel" aria-label="官方技能列表与搜索">
          <div class="skill-search">${icon('search')}<input id="librarySearch" type="search" placeholder="${esc(uiCopyLine('SK-02', 0))}" value="${esc(ui.libraryQuery)}" aria-label="搜索官方技能" autocomplete="off" spellcheck="false"><button type="button" class="search-clear" id="librarySearchClear" data-action="clear-library-search" aria-label="清除官方技能搜索" ${ui.libraryQuery ? '' : 'hidden'}>${icon('close')}</button></div>
          <div class="skill-filter-scroll" id="libraryFilters" role="group" aria-label="按职业筛选官方技能">${renderLibraryFilters()}</div>
          <div class="skill-result-meta"><span id="libraryCount">${countText}</span>${searchHelp ? `<span id="libraryMetaHint">${searchHelp}</span>` : ''}</div>
          <div class="skill-list" id="libraryList" aria-live="polite">${renderLibraryListHTML(visible)}</div>
        </aside>
        <section class="skill-detail-panel library-detail-panel" id="libraryDetail" aria-label="官方技能分栏详情与加入操作">${mobileDetailBar('library', currentLibraryDetailName())}${renderLibraryDetailHTML()}</section>
      </div>
    </section>`;
  }

  async function adoptOfficialSkill(id) {
    if (!RUNTIME.ready) { toast('官方技能库需要连接角色卡后端后使用', 'error'); return; }
    const item = officialLibrary.items.find(entry => entry.id === id);
    if (!item) return;
    ui.librarySelectedId = id;
    if (isOfficialSkillAdded(id)) {
      refreshLibraryListOnly();
      refreshLibraryDetailOnly();
      toast(`「${item.name}」已经在当前角色的技能表中了`);
      return;
    }
    const previous = current;
    const saved = await flushSave();
    if (!saved) return;
    try {
      const response = await apiRequest(`/characters/${encodeURIComponent(previous.id)}/skills/official`, { method: 'POST', body: { officialSkillId: id } });
      const updated = normalizeCharacter(response.character);
      serverRevisions.set(updated.id, response.revision);
      RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      const index = store.characters.findIndex(c => c.id === updated.id);
      if (index >= 0) store.characters[index] = updated;
      if (current && current.id === updated.id) current = updated;
      setSaveState('saved');
      refreshLive();
      if (activeRoute === 'library') renderRoute({ keepScroll: true });
      const addedState = response.skill ? skillEquipState(updated, response.skill) : null;
      const fullNote = addedState && addedState.toggle && !addedState.active;
      toast(response.alreadyPresent ? `「${item.name}」已经在当前角色的技能表中了` : `已将「${item.name}」加入「${updated.profile.name || '未命名角色'}」的技能表${fullNote ? '。' + uiCopyLine('SK-02', 7) : ''}`, 'success', fullNote ? 4600 : 3000);
      if (!response.alreadyPresent && response.skill && addedState && addedState.active) {
        const bonusText = describeSkillBonuses(response.skill);
        if (bonusText) toast(`已自动应用属性加成：${bonusText}（可在技能详情单独关闭）。`, 'success', 5200);
      }
    } catch (error) {
      toast('加入技能失败：' + (error && error.message ? error.message : '后端没有响应'), 'error', 5200);
    }
  }

  // ------------------------------------------------------------------------
  // Official item library (read-only Tencent Docs snapshot; prices keep their era/status)
  // ------------------------------------------------------------------------

  const ITEM_PRICE_FALLBACK = {
    current: { label: '售价', shortLabel: '', description: '' },
    legacy_era: { label: '旧时代标价 · 新价格有待商议', shortLabel: '旧时代标价 · 新价待议', description: '' },
    non_monetary: { label: '非卖品 · 非货币标价', shortLabel: '非卖品 · 非货币标价', description: '' },
  };

  function itemPriceInfo(status) {
    const fromSnapshot = officialItemLibrary.meta && officialItemLibrary.meta.pricePolicy && officialItemLibrary.meta.pricePolicy.statuses
      ? officialItemLibrary.meta.pricePolicy.statuses[status] : null;
    return { ...(ITEM_PRICE_FALLBACK[status] || ITEM_PRICE_FALLBACK.current), ...(fromSnapshot || {}) };
  }

  function itemSheetDisplay(item) {
    return String(item.sheetName || '').replace(/^装备-/, '');
  }

  function officialItemSearchHaystack(item) {
    const policy = itemPriceInfo(item.price.status);
    return [item.name, item.nameRaw || '', item.sheetName || '', item.kindLabel || '', item.quality || '', item.type || '', item.summary || '', item.effect || '', item.notes || '', item.rawText || '',
      item.price.raw, item.price.status, policy.label || '', policy.shortLabel || '', policy.description || '',
      ...Object.entries(item.fields || {}).flatMap(([key, value]) => [key, String(value)])].join('\n').toLowerCase();
  }

  function getVisibleOfficialItems() {
    const terms = searchTerms(ui.itemQuery);
    const sheet = ui.itemSheet || 'all';
    const priceStatus = ui.itemPriceFilter || 'all';
    return officialItemLibrary.items.filter(item => {
      if (sheet !== 'all' && item.sheetCode !== sheet) return false;
      if (priceStatus !== 'all' && item.price.status !== priceStatus) return false;
      if (!terms.length) return true;
      const haystack = officialItemSearchHaystack(item);
      return terms.every(term => haystack.includes(term));
    });
  }

  function findInventoryOfficialItem(officialItemId) {
    for (const location of ['backpack', 'warehouse']) {
      const found = current.inventory[location].find(item => item.officialItemId === officialItemId);
      if (found) return { location, item: found };
    }
    return null;
  }

  function ensureItemSelection(preferVisible = true) {
    const exists = officialItemLibrary.items.some(item => item.id === ui.itemSelectedId);
    if (exists && !preferVisible) return;
    const visible = getVisibleOfficialItems();
    if (!exists) ui.itemSelectedId = visible.length ? visible[0].id : null;
    else if (preferVisible && !visible.some(item => item.id === ui.itemSelectedId)) ui.itemSelectedId = visible.length ? visible[0].id : null;
  }

  async function loadOfficialItemLibrary(force = false) {
    if (officialItemLibrary.loading) return;
    officialItemLibrary.loading = true;
    officialItemLibrary.error = null;
    if (force) officialItemLibrary.loaded = false;
    if (activeRoute === 'items') renderRoute({ keepScroll: true });
    try {
      const metaResponse = await apiRequest('/official-items/meta');
      const items = [];
      let offset = 0;
      let total = 0;
      for (let page = 0; page < 20; page += 1) {
        const response = await apiRequest(`/official-items?limit=200&offset=${offset}`);
        total = response.total;
        items.push(...response.items);
        offset += response.items.length;
        if (!response.items.length || offset >= total) break;
      }
      officialItemLibrary.items = items;
      officialItemLibrary.meta = metaResponse.meta;
      officialItemLibrary.loaded = true;
      if (activeRoute === 'items') {
        ensureItemSelection(true);
        renderRoute({ keepScroll: true });
      }
    } catch (error) {
      officialItemLibrary.error = error && error.message ? error.message : '无法读取官方物品库';
      officialItemLibrary.loaded = false;
      if (activeRoute === 'items') renderRoute({ keepScroll: true });
    } finally {
      officialItemLibrary.loading = false;
      refreshLive();
    }
  }

  function renderItemSheetFilters() {
    const active = ui.itemSheet || 'all';
    const sheets = (officialItemLibrary.meta && officialItemLibrary.meta.sheets ? officialItemLibrary.meta.sheets : []).filter(sheet => sheet.count > 0);
    return [
      `<button type="button" class="filter-chip item-sheet-chip ${active === 'all' ? 'active' : ''}" data-action="set-item-sheet" data-sheet="all">${esc(uiLabel('UI-CAT-FILTER-ALL-ITEMS', '全部物品'))} <span class="filter-count">${officialItemLibrary.items.length}</span></button>`,
      ...sheets.map(sheet => `<button type="button" class="filter-chip item-sheet-chip ${active === sheet.code ? 'active' : ''}" data-action="set-item-sheet" data-sheet="${esc(sheet.code)}">${esc(sheet.name.replace(/^装备-/, ''))} <span class="filter-count">${sheet.count}</span></button>`),
    ].join('');
  }

  function renderItemPriceFilters() {
    const active = ui.itemPriceFilter || 'all';
    const summary = officialItemLibrary.meta && officialItemLibrary.meta.priceSummary ? officialItemLibrary.meta.priceSummary : {};
    const statuses = [
      ['all', uiLabel('UI-CAT-FILTER-ALL-PRICES', '全部价格'), summary.current + summary.legacy_era + summary.non_monetary],
      ['legacy_era', uiLabel('UI-CAT-FILTER-LEGACY', '旧时代待议'), summary.legacy_era],
      ['non_monetary', uiLabel('UI-CAT-FILTER-NON-MONETARY', '非卖品'), summary.non_monetary],
    ];
    return statuses.map(([code, label, count]) => `<button type="button" class="filter-chip item-price-filter status-${code} ${active === code ? 'active' : ''}" data-action="set-item-price-status" data-status="${code}">${label} <span class="filter-count">${count}</span></button>`).join('');
  }

  function renderItemPriceBadge(price) {
    if (price.status === 'current') return '';
    const policy = itemPriceInfo(price.status);
    return `<span class="item-price-status status-${price.status}">${icon('info')}${esc(policy.shortLabel || policy.label)}</span>`;
  }

  function renderItemListHTML(visible) {
    if (!officialItemLibrary.items.length) {
      const emptyLibrary = uiCopyLine('IT-02', 2);
      return emptyLibrary ? `<div class="skill-empty-list">${esc(emptyLibrary)}</div>` : '';
    }
    if (!visible.length) {
      const noMatch = uiCopyLine('IT-02', 3);
      return `<div class="skill-empty-list">${noMatch ? `<span>${esc(noMatch)}</span>` : ''}<div><button type="button" class="btn btn-soft btn-sm" data-action="reset-item-search">${esc(uiLabel('UI-CAT-CLEAR-FILTER', '清除搜索与筛选'))}</button></div></div>`;
    }
    const terms = searchTerms(ui.itemQuery);
    return visible.map(item => {
      const owned = findInventoryOfficialItem(item.id);
      const selected = item.id === ui.itemSelectedId;
      const snippet = makeSnippet(item.summary || item.effect || '', terms, 32);
      const addLabel = owned ? `已在${owned.location === 'backpack' ? '背包' : '仓库'}` : `将「${item.name}」加入背包`;
      return `<div class="library-row item-row ${selected ? 'active' : ''}" data-item-status="${item.price.status}">
        <button type="button" class="library-row-main item-row-main" data-action="select-official-item" data-id="${esc(item.id)}" aria-pressed="${selected}">
          <span class="library-row-top"><span class="library-row-name" title="${esc(item.name)}">${highlight(item.name, terms)}</span><span class="item-sheet-tag">${esc(itemSheetDisplay(item))}</span><span class="item-row-price-line"><strong class="item-row-price">${highlight(item.price.raw, terms)}</strong>${renderItemPriceBadge(item.price)}</span></span>
          <span class="library-row-snippet">${highlight(snippet, terms)}</span>
        </button>
        <button type="button" class="library-row-add ${owned ? 'added' : ''}" data-action="adopt-official-item" data-id="${esc(item.id)}" data-location="backpack" ${owned ? 'disabled' : ''} aria-label="${esc(addLabel)}" title="${esc(addLabel)}">${owned ? icon('check') : icon('plus')}</button>
      </div>`;
    }).join('');
  }

  function renderItemSpecsHTML(item, terms) {
    const skipped = new Set(['名称', '品质', '类型', '售价', '价格', '简介', '效果', 'PS', '原始文本（复制用）']);
    const rows = Object.entries(item.fields || {}).filter(([key, value]) => !skipped.has(key) && !key.startsWith('前面玩意') && String(value ?? '').trim());
    if (!rows.length) return '';
    return `<dl class="item-spec-grid">${rows.map(([key, value]) => `<div><dt>${esc(key)}</dt><dd>${highlight(String(value).trim(), terms)}</dd></div>`).join('')}</dl>`;
  }

  function renderItemPriceBoxHTML(item) {
    const price = item.price;
    if (price.status === 'current') {
      return `<div class="item-price-box status-current">
        <div class="item-price-box-head"><span class="item-price-label">${icon('coin')}售价</span><strong class="item-price-amount">${esc(price.raw)}</strong></div>
      </div>`;
    }
    const policy = itemPriceInfo(price.status);
    const iconName = price.status === 'non_monetary' ? 'bookmark' : 'info';
    const comment = price.comment;
    let commentDate = '';
    if (comment && comment.createdAt) {
      const stamp = Date.parse(comment.createdAt);
      if (Number.isFinite(stamp)) commentDate = new Date(stamp).toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' });
    }
    const nonMonetaryNote = price.status === 'non_monetary' ? uiCopyLine('IT-04', 0) : '';
    return `<div class="item-price-box status-${price.status}">
      <div class="item-price-box-head"><span class="item-price-label">${icon(iconName)}${esc(policy.label || '价格')}</span><strong class="item-price-amount">${esc(price.raw)}</strong></div>
      ${nonMonetaryNote ? `<p class="item-price-desc">${esc(nonMonetaryNote)}</p>` : ''}
    </div>`;
  }

  function renderItemDetailHTML() {
    const item = officialItemLibrary.items.find(entry => entry.id === ui.itemSelectedId) || null;
    // 空库与无匹配的说明只保留在列表一侧，这里不再重复一段空态文案。
    if (!item) return '';
    const terms = searchTerms(ui.itemQuery);
    const owned = findInventoryOfficialItem(item.id);
    const characterName = current.profile.name.trim() || '未命名角色';
    const locationLabel = owned ? (owned.location === 'backpack' ? '背包' : '仓库') : '';
    const sourceNote = uiCopyLine('IT-02', 5, { 来源子表: item.sheetName, 行号: item.source.row || '—', 原单元格: item.price.source && item.price.source.cell ? item.price.source.cell : '—' });
    const joinNote = uiCopyLine('IT-02', 6, { 角色名: characterName });
    const actionArea = owned
      ? `<span class="item-owned-badge">${icon('check')}${esc(uiLabel('UI-CAT-ITEM-OWNED', '已在「' + characterName + '」的' + locationLabel, { 角色名: characterName, 位置: locationLabel }))}</span>`
      : `<div class="item-adopt-actions"><button type="button" class="btn btn-primary btn-lg" data-action="adopt-official-item" data-id="${esc(item.id)}" data-location="backpack">${icon('inventory')}${esc(uiLabel('UI-CAT-ITEM-BACKPACK', '加入背包'))}</button><button type="button" class="btn btn-soft btn-lg" data-action="adopt-official-item" data-id="${esc(item.id)}" data-location="warehouse">${icon('bookmark')}${esc(uiLabel('UI-CAT-ITEM-WAREHOUSE', '存入仓库'))}</button></div>`;
    return `<div class="library-detail-inner item-detail-inner">
      <div class="library-detail-top"><div><p class="eyebrow">OFFICIAL ITEM · ${esc(item.sheetName)}</p><h2>${highlight(item.name, terms)}</h2></div><span class="chip chip-gold">${icon('inventory')} 官方物品</span></div>
      <div class="chips-row library-detail-tags"><span class="item-sheet-tag">${esc(item.sheetName)}</span>${item.quality ? `<span class="chip">${highlight(item.quality, terms)}</span>` : ''}${item.type ? `<span class="chip">${highlight(item.type, terms)}</span>` : ''}</div>
      ${renderItemPriceBoxHTML(item)}
      ${sourceNote ? `<div class="library-origin">${icon('info')} ${esc(sourceNote)}</div>` : ''}
      ${renderItemSpecsHTML(item, terms)}
      <div class="item-copy-block">
        ${item.summary ? `<section class="item-copy-section"><h3>简介</h3><p>${highlight(item.summary, terms)}</p></section>` : ''}
        ${item.effect ? `<section class="item-copy-section item-effect-section"><h3>${icon('spark')}效果</h3><div class="item-effect-text">${highlight(item.effect, terms)}</div></section>` : ''}
        ${item.notes ? `<section class="item-copy-section item-notes-section"><h3>${icon('bookmark')}PS / 备注</h3><p>${highlight(item.notes, terms)}</p></section>` : ''}
      </div>
      <div class="library-detail-foot item-detail-foot">
        ${joinNote ? `<span class="skill-foot-note">${icon('info')}${esc(joinNote)}</span>` : ''}
        ${actionArea}
      </div>
    </div>`;
  }

  function updateItemResultMeta(visible) {
    const count = $('#itemResultCount');
    if (!count) return;
    const total = officialItemLibrary.items.length;
    const filtered = Boolean(ui.itemQuery.trim() || (ui.itemSheet && ui.itemSheet !== 'all') || (ui.itemPriceFilter && ui.itemPriceFilter !== 'all'));
    count.innerHTML = filtered ? `找到 <strong>${visible.length}</strong> 项 / 共 ${total} 项` : `共 <strong>${total}</strong> 项物品`;
    // 搜索范围与多关键词规则固定在 #itemResultHint 的行内 `?` 帮助中，这里不再改写。
  }

  function refreshItemFiltersOnly() {
    const sheetFilters = $('#itemSheetFilters');
    if (sheetFilters) sheetFilters.innerHTML = renderItemSheetFilters();
    const priceFilters = $('#itemPriceFilters');
    if (priceFilters) priceFilters.innerHTML = renderItemPriceFilters();
  }

  function refreshItemListOnly() {
    const list = $('#itemList');
    if (!list) return;
    const visible = getVisibleOfficialItems();
    list.innerHTML = renderItemListHTML(visible);
    updateItemResultMeta(visible);
    refreshItemFiltersOnly();
  }

  function refreshItemDetailOnly() {
    const detail = $('#itemDetail');
    if (detail) detail.innerHTML = mobileDetailBar('items', currentItemDetailName()) + renderItemDetailHTML();
  }

  function updateItemResults(preferVisible = true) {
    if (preferVisible) ensureItemSelection(true);
    refreshItemListOnly();
    refreshItemDetailOnly();
  }

  function resetItemSearch() {
    ui.itemQuery = '';
    ui.itemSheet = 'all';
    ui.itemPriceFilter = 'all';
    const input = $('#itemSearch');
    if (input) input.value = '';
    const clear = $('#itemSearchClear');
    if (clear) clear.hidden = true;
    if ($('#itemList')) updateItemResults(true);
    else renderRoute({ keepScroll: true });
  }

  /** 搜索框按 ↑ / ↓ 在当前可见列表里上下切选，保持焦点在输入框并滚动选中项进入视野。 */
  function moveListSelection(kind, delta) {
    if (kind === 'skill') {
      const visible = getVisibleSkills();
      if (!visible.length) return;
      let index = visible.findIndex(row => row.id === ui.selectedSkillId);
      if (index < 0) index = delta > 0 ? -1 : 0;
      const next = Math.min(visible.length - 1, Math.max(0, index + delta));
      if (visible[next].id === ui.selectedSkillId) {
        const currentActive = $('#skillList .skill-list-item.active');
        if (currentActive) currentActive.scrollIntoView({ block: 'nearest' });
        return;
      }
      ui.selectedSkillId = visible[next].id;
      resetSkillDetailViewState();
      refreshSkillListOnly(true);
      refreshSkillDetailOnly();
      const active = $('#skillList .skill-list-item.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (kind === 'library') {
      const visible = getVisibleOfficialSkills();
      if (!visible.length) return;
      let index = visible.findIndex(item => item.id === ui.librarySelectedId);
      if (index < 0) index = delta > 0 ? -1 : 0;
      const next = Math.min(visible.length - 1, Math.max(0, index + delta));
      ui.librarySelectedId = visible[next].id;
      refreshLibraryListOnly();
      refreshLibraryDetailOnly();
      const active = $('#libraryList .library-row.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
      return;
    }
    if (kind === 'item') {
      const visible = getVisibleOfficialItems();
      if (!visible.length) return;
      let index = visible.findIndex(item => item.id === ui.itemSelectedId);
      if (index < 0) index = delta > 0 ? -1 : 0;
      const next = Math.min(visible.length - 1, Math.max(0, index + delta));
      ui.itemSelectedId = visible[next].id;
      refreshItemListOnly();
      refreshItemDetailOnly();
      const active = $('#itemList .library-row.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
      return;
    }
  }

  function renderOfficialItems() {
    const eyebrow = uiLabel('UI-CAT-ITEM-EYEBROW', 'OFFICIAL ITEMS · 在线物品表快照');
    const title = uiLabel('UI-CAT-ITEM-TITLE', '官方物品库');
    const description = 'IT-01';
    const offlineBanner = renderCloudOfflineBanner('reload-items', '重新连接');
    if (officialItemLibrary.error) {
      return `<section class="page page-items">${pageHead(eyebrow, title, description)}${offlineBanner}${renderCloudStatePanel({
        variant: 'error',
        iconName: 'inventory',
        title: uiLabel('UI-CAT-ERROR-ITEM', '暂时读不到官方物品库'),
        message: officialItemLibrary.error,
        retryAction: 'reload-items',
        retryLabel: uiLabel('UI-CAT-RELOAD-ITEM', '重新读取'),
      })}</section>`;
    }
    if (!officialItemLibrary.loaded) {
      return `<section class="page page-items">${pageHead(eyebrow, title, description)}${offlineBanner}${renderCloudSkeleton('catalog')}</section>`;
    }
    ensureItemSelection(true);
    const visible = getVisibleOfficialItems();
    const total = officialItemLibrary.items.length;
    const meta = officialItemLibrary.meta || {};
    const syncTime = meta.syncedAt ? formatWhen(Date.parse(meta.syncedAt)) : '';
    const actions = `<span class="chip chip-teal">${icon('check')} 后端已同步 ${total} 项</span><button type="button" class="btn btn-soft" data-action="sync-cloud-catalog" ${ui.cloud.syncBusy ? 'disabled' : ''}>${icon('cloud')}${esc(uiLabel('UI-CAT-SYNC-CLOUD', '从云端同步'))}</button><button type="button" class="btn btn-ghost" data-action="reload-items">${icon('search')}${esc(uiLabel('UI-CAT-REFRESH-ITEM', '刷新物品库'))}</button>`;
    const fullHead = pageHead(eyebrow, title, description, actions);
    const filtered = Boolean(ui.itemQuery.trim() || (ui.itemSheet && ui.itemSheet !== 'all') || (ui.itemPriceFilter && ui.itemPriceFilter !== 'all'));
    const countText = filtered ? `找到 <strong>${visible.length}</strong> 项 / 共 ${total} 项` : `共 <strong>${total}</strong> 项物品`;
    const searchHelp = uiLineHelp('IT-02', 1, { className: 'ui-help-inline', title: '查看搜索说明' });
    const pane = ui.mobilePane && ui.mobilePane.items === 'detail' ? 'detail' : 'list';
    return `<section class="page page-items">
      ${fullHead}
      ${offlineBanner}
      <div class="library-sync-note">${icon('info')}<span>数据库快照生成于 ${esc(meta.generatedAt ? meta.generatedAt.slice(0, 10) : '未知')}${syncTime ? ' · 后端同步于 ' + esc(syncTime) : ''}${meta.contentSha256 ? ' · 内容指纹 ' + esc(meta.contentSha256.slice(0, 12)) : ''}。正在使用当前角色：<strong>${esc(current.profile.name.trim() || '未命名角色')}</strong>。</span>${uiLineHelp('IT-02', 4, { className: 'ui-help-inline', title: '查看快照与价格说明' })}</div>
      ${cloudCatalogSyncStatusHtml()}
      <div class="skills-workbench library-workbench item-workbench mobile-pane-${pane}">
        <aside class="skill-list-panel library-list-panel item-list-panel" aria-label="官方物品列表与搜索">
          <div class="skill-search">${icon('search')}<input id="itemSearch" type="search" placeholder="${esc(uiCopyLine('IT-02', 0))}" value="${esc(ui.itemQuery)}" aria-label="搜索官方物品" autocomplete="off" spellcheck="false"><button type="button" class="search-clear" id="itemSearchClear" data-action="clear-item-search" aria-label="清除官方物品搜索" ${ui.itemQuery ? '' : 'hidden'}>${icon('close')}</button></div>
          <div class="item-filter-shell">
            <div class="item-filter-row"><span class="item-filter-label">${esc(uiLabel('UI-CAT-FILTER-CATEGORY', '分类'))}</span><div class="skill-filter-scroll item-filter-scroll" id="itemSheetFilters" role="group" aria-label="按子表筛选官方物品">${renderItemSheetFilters()}</div></div>
            <div class="item-filter-row"><span class="item-filter-label">${esc(uiLabel('UI-CAT-FILTER-PRICE', '价格'))}</span><div class="skill-filter-scroll item-filter-scroll" id="itemPriceFilters" role="group" aria-label="按价格状态筛选官方物品">${renderItemPriceFilters()}</div></div>
          </div>
          <div class="skill-result-meta"><span id="itemResultCount">${countText}</span>${searchHelp ? `<span id="itemResultHint">${searchHelp}</span>` : ''}</div>
          <div class="skill-list item-list" id="itemList" aria-live="polite">${renderItemListHTML(visible)}</div>
        </aside>
        <section class="skill-detail-panel library-detail-panel item-detail-panel" id="itemDetail" aria-label="官方物品详情与加入操作">${mobileDetailBar('items', currentItemDetailName())}${renderItemDetailHTML()}</section>
      </div>
    </section>`;
  }

  async function adoptOfficialItem(id, location = 'backpack') {
    if (!RUNTIME.ready) { toast('官方物品库需要连接角色卡后端后使用', 'error'); return; }
    const entry = officialItemLibrary.items.find(item => item.id === id);
    if (!entry) return;
    ui.itemSelectedId = id;
    const already = findInventoryOfficialItem(id);
    if (already) {
      refreshItemListOnly();
      refreshItemDetailOnly();
      toast(`「${entry.name}」已经在当前角色的${already.location === 'backpack' ? '背包' : '仓库'}里了`);
      return;
    }
    const previous = current;
    const saved = await flushSave();
    if (!saved) return;
    try {
      const response = await apiRequest(`/characters/${encodeURIComponent(previous.id)}/items/official`, { method: 'POST', body: { officialItemId: id, location } });
      const updated = normalizeCharacter(response.character);
      serverRevisions.set(updated.id, response.revision);
      RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      const index = store.characters.findIndex(c => c.id === updated.id);
      if (index >= 0) store.characters[index] = updated;
      if (current && current.id === updated.id) current = updated;
      setSaveState('saved');
      refreshLive();
      if (activeRoute === 'items') renderRoute({ keepScroll: true });
      if (response.alreadyPresent) toast(`「${entry.name}」已经在当前角色的${response.existingLocation === 'warehouse' ? '仓库' : '背包'}里了`);
      else toast(`已将「${entry.name}」放入「${updated.profile.name || '未命名角色'}」的${response.location === 'warehouse' ? '仓库' : '背包'}`);
    } catch (error) {
      toast('加入物品失败：' + (error && error.message ? error.message : '后端没有响应'), 'error', 5200);
    }
  }

  // ------------------------------------------------------------------------
  // Traits
  // ------------------------------------------------------------------------

  function renderFeatureCard(f) {
    const note = current.featureNotes[f.id] || '';
    const levelText = f.level !== null && f.level !== undefined ? 'Lv.' + esc(f.level) : '特性';
    return `<details class="feature-card" data-feature-id="${esc(f.id)}">
      <summary><span class="feature-level">${levelText}</span><span class="feature-card-name">${esc(f.name)}</span></summary>
      <div class="feature-card-body">
        <p class="feature-effect">${esc(f.effect)}</p>
        <div class="feature-note"><label>${icon('edit')}${esc(uiLabel('UI-TR-MY-NOTE', '我的备注'))}</label><textarea rows="2" data-bind="featureNotes.${esc(f.id)}" placeholder="${esc(uiCopyLine('TR-03', 3))}">${esc(note)}</textarea></div>
      </div>
    </details>`;
  }

  function renderAutoGroup(group) {
    const count = group.features.length;
    const hint = group.emptyHint || '';
    const body = count
      ? `<div class="feature-list">${group.features.map(renderFeatureCard).join('')}</div>`
      : (hint ? `<div class="auto-empty"><div class="empty-inline">${icon('info')}<span>${esc(hint)}</span></div></div>` : '');
    return `<section class="panel auto-group" data-feature-group="${esc(group.key)}">
      <div class="auto-group-head"><div class="auto-group-title"><span class="auto-group-icon ${group.iconClass}">${icon(group.icon)}</span><div><h2>${esc(group.title)}</h2><p class="auto-group-context">${esc(group.context)}</p></div></div><span class="chip ${count ? 'chip-teal' : ''}">${count ? count + ' 项' : '待补全'}</span></div>
      ${body}
    </section>`;
  }

  function renderTraits() {
    const c = current;
    const p = c.profile;
    const d = computeCharacter(c);
    const groups = getAutoFeatureGroups(c);
    const autoCount = groups.reduce((total, g) => total + g.features.length, 0);
    const originMeta = ORIGIN_BY_NAME[p.origin] || null;
    const originFeatures = getOriginFeatures(p.origin);
    const originSections = getOriginReferenceSections(p.origin);
    const originReferenceCount = originSections.length
      ? originSections.reduce((total, section) => total + section.features.length, 0)
      : originFeatures.length;
    const usedOriginRefs = new Set(c.customTraits.map(t => t.refId).filter(Boolean));
    const tr03 = [0, 1, 2, 3].map(line => uiCopyLine('TR-03', line));
    const customEmpty = uiCopyLine('TR-04', 0);
    const customDesc = uiCopy('TR-02', 0);
    const originDesc = originMeta ? uiCopyLine('TR-05', 0, { 故乡名: originMeta.name }) : '';
    const originEmpty = uiCopyLine('TR-05', 1);
    const noOriginCopy = uiCopyLine('TR-05', 2);
    const noGroupsHint = uiCopyLine('TR-05', 3);
    const autoHelp = helpDetails('TR-02', { index: 1, className: 'ui-help-inline', title: '查看自动特性说明' });

    const statusStrip = `<div class="trait-status-strip">
      <span class="chip chip-teal">${icon('traits')}自动特性 <b>${autoCount}</b> 项</span>
      <span class="chip chip-gold">${icon('bookmark')}自选特性 <b data-live="count.customTraits">${d.counts.customTraits}</b> 项</span>
      ${p.cls ? `<span class="chip">${esc(p.cls)}${p.subclass ? ' · ' + esc(p.subclass) : ''}${parseLevel(p.level) ? ' · Lv.' + esc(parseLevel(p.level)) : ' · 等级未填'}</span>` : `<span class="chip chip-rose">职业与等级尚未填写</span>`}
    </div>`;
    const traitsTab = ['auto', 'custom', 'origin'].includes(ui.traitsMobileTab) ? ui.traitsMobileTab : 'auto';
    const traitsMobileTabs = `<div class="mobile-section-tabs traits-mobile-tabs" role="tablist" aria-label="特性能力分区">
      <button type="button" class="mobile-section-tab ${traitsTab === 'auto' ? 'is-active' : ''}" role="tab" aria-selected="${traitsTab === 'auto'}" data-action="switch-traits-tab" data-tab="auto">${esc(uiLabel('UI-TR-SEC-AUTO', '职业特性'))}</button>
      <button type="button" class="mobile-section-tab ${traitsTab === 'custom' ? 'is-active' : ''}" role="tab" aria-selected="${traitsTab === 'custom'}" data-action="switch-traits-tab" data-tab="custom">${esc(uiLabel('UI-TR-SEC-CUSTOM', '自选特性'))}</button>
      <button type="button" class="mobile-section-tab ${traitsTab === 'origin' ? 'is-active' : ''}" role="tab" aria-selected="${traitsTab === 'origin'}" data-action="switch-traits-tab" data-tab="origin">${esc(uiLabel('UI-TR-TAB-ORIGIN', '故乡参考'))}</button>
    </div>`;

    const customBody = c.customTraits.length
      ? `<div class="custom-traits">${c.customTraits.map((trait, index) => `<div class="custom-trait-card">
          <div class="custom-trait-top"><input class="input" type="text" data-bind="customTraits.${index}.name" value="${esc(trait.name)}" placeholder="${esc(tr03[0])}" aria-label="自选特性${index + 1}名称" maxlength="80"><button type="button" class="icon-btn" data-action="remove-custom-trait" data-id="${esc(trait.id)}" title="移除这一项特性" aria-label="移除自选特性${index + 1}">${icon('trash')}</button></div>
          <div class="custom-trait-fields">
            <div class="field"><label>效果</label><textarea class="textarea" data-bind="customTraits.${index}.effect" placeholder="${esc(tr03[1])}">${esc(trait.effect)}</textarea></div>
            <div class="field"><label>备注</label><textarea class="textarea" data-bind="customTraits.${index}.note" placeholder="${esc(tr03[2])}">${esc(trait.note)}</textarea></div>
            <div class="field linkage-targets-field"><label>可联动强化的技能/特征（可选）</label><input class="input" type="text" maxlength="300" data-bind="customTraits.${index}.linkageTargets" value="${esc(trait.linkageTargets || '')}" placeholder="例如：拳脚、圣诞、苍蓝圣诞的静谧（留空则自动按效果文本识别）" autocomplete="off"></div>
          </div>
        </div>`).join('')}</div>`
      : `<div class="empty-state compact"><div class="empty-icon">${icon('bookmark')}</div>${customEmpty ? `<p>${esc(customEmpty)}</p>` : ''}<button type="button" class="btn btn-soft btn-sm" data-action="add-custom-trait">${icon('plus')}${esc(uiLabel('UI-TR-ADD-CUSTOM', '添加自选特性'))}</button></div>`;

    const renderOriginFeatureItems = features => `<div class="origin-feature-list">${features.map(f => `<details class="origin-feature"><summary>${esc(f.name)}</summary><div class="origin-feature-body"><p class="origin-feature-effect">${esc(f.effect)}</p><button type="button" class="btn btn-soft btn-sm" data-action="add-origin-feature" data-feature-id="${esc(f.id)}" ${usedOriginRefs.has(f.id) ? 'disabled' : ''}>${usedOriginRefs.has(f.id) ? icon('check') + esc(uiLabel('UI-TR-RECORDED', '已收录')) : icon('plus') + esc(uiLabel('UI-TR-RECORD', '收录到自选特性'))}</button></div></details>`).join('')}</div>`;
    const renderOriginSection = section => {
      const head = `<span class="origin-ref-title">${esc(section.title)}</span><span class="origin-ref-badge">${esc(section.badge)}</span>`;
      const note = section.note ? `<p class="origin-ref-note">${esc(section.note)}</p>` : '';
      const body = section.features.length
        ? renderOriginFeatureItems(section.features)
        : (originEmpty ? `<div class="empty-inline">${icon('info')}<span>${esc(originEmpty)}</span></div>` : '');
      if (section.collapsible) {
        return `<details class="origin-ref-group"><summary class="origin-ref-head">${head}</summary><div class="origin-ref-body">${note}${body}</div></details>`;
      }
      return `<section class="origin-ref-section"><div class="origin-ref-head">${head}</div>${note}${body}</section>`;
    };

    const sideHtml = [];
    if (originMeta) {
      sideHtml.push(`<section class="panel suggestions-panel">
        <p class="panel-kicker">ORIGIN REFERENCE</p><div class="panel-title-row" style="margin-bottom:9px"><h2 class="panel-title"><span class="title-icon">${icon('flag')}</span>${esc(uiLabel('UI-TR-ORIGIN-REF', '故乡特性参考'))}</h2><span class="chip">${originReferenceCount} 项</span></div>
        ${originDesc ? `<p class="panel-desc">${esc(originDesc)}</p>` : ''}
        ${originSections.length
          ? `<div class="origin-ref-sections">${originSections.map(renderOriginSection).join('')}</div>`
          : (originFeatures.length ? renderOriginFeatureItems(originFeatures) : (originEmpty ? `<div class="empty-inline">${icon('info')}<span>${esc(originEmpty)}</span></div>` : ''))}
      </section>`);
    } else {
      sideHtml.push(`<section class="panel suggestions-panel"><p class="panel-kicker">ORIGIN REFERENCE</p><div class="mini-title">${icon('flag')}${esc(uiLabel('UI-TR-ORIGIN-REF', '故乡特性参考'))}</div>${noOriginCopy ? `<p style="margin:0 0 12px;color:var(--ink-soft);font-size:12px;line-height:1.85">${esc(noOriginCopy)}</p>` : ''}<button type="button" class="btn btn-soft btn-sm" data-action="go-profile">${esc(uiLabel('UI-TR-ORIGIN-GO-PROFILE', '去基础档案选择故乡 →'))}</button></section>`);
    }
    if (autoHelp) sideHtml.push(`<section class="panel info-card"><div class="mini-title">${icon('info')}${esc(uiLabel('UI-TR-AUTO-HELP', '自动特性说明'))}${autoHelp}</div></section>`);

    return `<section class="page page-traits">
      ${pageHead(uiLabel('UI-TR-PAGE-EYEBROW', 'TRAITS & ABILITIES'), uiLabel('UI-TR-PAGE-TITLE', '特性能力'), 'TR-01', `<button type="button" class="btn btn-ghost" data-action="go-profile">${icon('edit')}${esc(uiLabel('UI-TR-IMPROVE-PROFILE', '完善职业与等级'))}</button>`)}
      ${statusStrip}
      ${traitsMobileTabs}
      <div class="trait-layout mobile-tab-${traitsTab}">
        <div class="trait-main">
          <section class="panel" id="customTraits">
            <p class="panel-kicker">CUSTOM TRAITS</p>
            <div class="panel-title-row" style="margin-bottom:9px"><h2 class="panel-title"><span class="title-icon">${icon('bookmark')}</span>${esc(uiLabel('UI-TR-SEC-CUSTOM', '自选特性'))}</h2><button type="button" class="btn btn-soft btn-sm" data-action="add-custom-trait">${icon('plus')}${esc(uiLabel('UI-TR-ADD-CUSTOM', '添加自选特性'))}</button></div>
            ${customDesc ? `<p class="panel-desc">${esc(customDesc)}</p>` : ''}
            ${customBody}
          </section>
          ${groups.length ? groups.map(renderAutoGroup).join('') : `<section class="panel auto-group"><div class="auto-group-head"><div class="auto-group-title"><span class="auto-group-icon">${icon('traits')}</span><div><h2>${esc(uiLabel('UI-TR-SEC-AUTO', '职业特性'))}</h2><p class="auto-group-context">尚未选择职业</p></div></div><span class="chip chip-rose">待补全</span></div>${noGroupsHint ? `<div class="auto-empty"><div class="empty-inline">${icon('info')}<span>${esc(noGroupsHint)}</span></div></div>` : ''}<div style="margin-top:13px"><button type="button" class="btn btn-primary btn-sm" data-action="go-profile">${icon('edit')}${esc(uiLabel('UI-TR-GO-PROFILE', '去填写职业与等级'))}</button></div></section>`}
        </div>
        <aside class="trait-side" aria-label="特性参考与说明">${sideHtml.join('')}</aside>
      </div>
    </section>`;
  }

  // ------------------------------------------------------------------------
  // Inventory & ledger
  // ------------------------------------------------------------------------

  function resourceDefFor(resource) {
    return RESOURCE_DEFS.find(r => r.id === resource.id) || { id: resource.id, name: resource.name || '', icon: 'bookmark', custom: false };
  }

  function isCustomResourceActive(resource, def) {
    if (!resource) return false;
    const meta = def || resourceDefFor(resource);
    if (!meta.custom) return true;
    if (Array.isArray(resource.entries) && resource.entries.length > 0) return true;
    const name = String(resource.name || '').trim();
    if (name && name !== meta.name) return true;
    return Array.isArray(ui.revealedCustomResources) && ui.revealedCustomResources.includes(resource.id);
  }

  function renderResourceStrip(d) {
    const derivedResources = (d && d.resources) || {};
    const revealed = Array.isArray(ui.revealedCustomResources) ? ui.revealedCustomResources : [];
    const visible = (Array.isArray(current.resources) ? current.resources : []).filter(resource => {
      if (!resource || !resource.id) return false;
      if (resource.id === 'coin') return true;
      const def = resourceDefFor(resource);
      const data = derivedResources[resource.id] || { balance: 0, count: 0 };
      if (num(data.balance) !== 0) return true;
      if (Array.isArray(resource.entries) && resource.entries.length > 0) return true;
      if (def.custom) {
        const name = String(resource.name || '').trim();
        if (name && name !== def.name) return true;
        if (revealed.includes(resource.id)) return true;
      }
      return false;
    });
    const pills = visible.map(resource => {
      const def = resourceDefFor(resource);
      const data = derivedResources[resource.id] || { balance: 0, count: 0 };
      const label = def.custom ? (String(resource.name || '').trim() || def.name) : (String(resource.name || '').trim() || def.name);
      return `<button type="button" class="resource-pill" data-action="open-ledger" data-resource="${esc(resource.id)}" data-resource-id="${esc(resource.id)}" title="点击为「${esc(label)}」记一笔" aria-label="${esc(label)}，余额 ${esc(fmt(data.balance))}，点击记账">
        <span class="resource-pill-icon">${icon(def.icon)}</span><span class="resource-pill-name">${esc(label)}</span><strong class="resource-pill-balance${num(data.balance) < 0 ? ' negative' : ''}" data-live="resource.${esc(resource.id)}.balance">${fmt(data.balance)}</strong>
      </button>`;
    }).join('');
    const ledgerActive = ui.inventoryTab === 'ledger';
    return `<div class="resource-strip" role="group" aria-label="资源速览">
      <div class="resource-strip-scroll">${pills}</div>
      <button type="button" class="resource-strip-all${ledgerActive ? ' is-active' : ''}" data-action="switch-inventory-tab" data-tab="ledger" aria-pressed="${ledgerActive}" title="查看全部资源账本">${icon('scroll')}<span>${esc(uiLabel('UI-INV-LEDGER-ALL', '全部账本'))}</span></button>
    </div>`;
  }

  function renderResourceCards(d) {
    const cards = [];
    const hiddenCustom = [];
    (Array.isArray(current.resources) ? current.resources : []).forEach(resource => {
      const def = resourceDefFor(resource);
      if (!isCustomResourceActive(resource, def)) { hiddenCustom.push(resource); return; }
      const data = d.resources[resource.id] || { balance: 0, count: 0 };
      const title = def.custom
        ? `<input class="resource-name-input" type="text" data-bind="resources.${RESOURCE_DEFS.indexOf(def)}.name" value="${esc(resource.name)}" placeholder="${esc(uiCopyLine('INV-03', 2))}" aria-label="自定义资源名称" maxlength="16">`
        : `<h3 class="resource-name">${esc(resource.name)}</h3>`;
      cards.push(`<article class="resource-card" data-resource-id="${esc(resource.id)}">
        <div class="resource-head"><span class="resource-icon">${icon(def.icon)}</span>${title}</div>
        <strong class="resource-balance ${data.balance < 0 ? 'negative' : ''}" data-live="resource.${resource.id}.balance">${fmt(data.balance)}</strong>
        <button type="button" class="resource-foot" data-action="open-ledger" data-resource="${esc(resource.id)}" aria-label="编辑${esc(resource.name)}账单"><span data-live="resource.${resource.id}.count">${data.count ? data.count + ' 条流水' : esc(uiLabel('UI-INV-LEDGER-RECORD', '记一笔'))}</span>${icon('arrow')}</button>
      </article>`);
    });
    if (hiddenCustom.length) {
      cards.push(`<button type="button" class="resource-card resource-add-card" data-action="reveal-custom-resource" aria-label="添加自定义幕间资源">
        <span class="resource-add-icon">${icon('plus')}</span>
        <span class="resource-add-title">${esc(uiLabel('UI-INV-ADD-RESOURCE', '添加自定义资源'))}</span>
        <span class="resource-add-sub">还可添加 ${hiddenCustom.length} 项自定义幕间资源</span>
      </button>`);
    }
    return cards.join('');
  }

  function itemQualityDatalistHtml() {
    return `<datalist id="itemQualityList"><option value="白色"></option><option value="绿色"></option><option value="蓝色"></option><option value="紫色"></option><option value="金色"></option><option value="红色"></option></datalist>`;
  }

  function qualityBadgeHtml(quality) {
    const text = String(quality || '').trim();
    if (!text) return '';
    const tone = ITEM_TOOLS.qualityTone ? ITEM_TOOLS.qualityTone(text) : 'neutral';
    return `<span class="quality-badge tone-${esc(tone)}">${esc(text)}</span>`;
  }

  function starterClassNames() {
    return ['武者', '魔法师', '科技战士', '异能者', '契约人', '秘器师'];
  }

  function starterGuideForClass(clsName) {
    const table = ITEM_TOOLS.STARTER_GEAR_BY_CLASS || {};
    return Object.prototype.hasOwnProperty.call(table, clsName) ? table[clsName] : null;
  }

  function starterClaimedSet() {
    const ids = current.starterGear && Array.isArray(current.starterGear.claimedIds) ? current.starterGear.claimedIds : [];
    return new Set(ids);
  }

  function originStarterEntries(traitItems) {
    const source = Array.isArray(traitItems) ? traitItems : ((ITEM_TOOLS.getStarterGearGuide(current) || {}).originTraitItems || []);
    const entries = [];
    source.forEach(trait => {
      if (!trait || !trait.name) return;
      (Array.isArray(trait.items) ? trait.items : []).forEach((item, index) => {
        entries.push({ key: 'origin:' + trait.name + ':base:' + index, trait, identity: '', item, label: item.name || '初始物品' });
      });
      if (trait.byIdentity && typeof trait.byIdentity === 'object') {
        Object.keys(trait.byIdentity).forEach(identity => {
          const list = Array.isArray(trait.byIdentity[identity]) ? trait.byIdentity[identity] : [];
          list.forEach((item, index) => {
            entries.push({ key: 'origin:' + trait.name + ':' + identity + ':' + index, trait, identity, item, label: (identity ? identity + ' · ' : '') + (item.name || '初始物品') });
          });
        });
      }
    });
    return entries;
  }

  function findStarterGroup(groupId) {
    if (!groupId) return null;
    const guide = ITEM_TOOLS.getStarterGearGuide(current) || {};
    if (guide.cls === '超级使用者') {
      for (const name of starterClassNames()) {
        const classGuide = starterGuideForClass(name);
        if (!classGuide) continue;
        const group = (classGuide.groups || []).find(entry => entry.id === groupId);
        if (group) return { group, cls: name, guide: classGuide };
      }
      return null;
    }
    if (!guide.classGuide) return null;
    const group = (guide.classGuide.groups || []).find(entry => entry.id === groupId);
    return group ? { group, cls: guide.cls, guide: guide.classGuide } : null;
  }

  function renderStarterGroupCards(groups, claimed) {
    const list = Array.isArray(groups) ? groups : [];
    if (!list.length) return `<div class="core-gear-empty">这个职业暂时没有可领取的开局物品组。</div>`;
    return `<div class="starter-group-grid">${list.map(group => {
      const items = Array.isArray(group.items) ? group.items : [];
      const isClaimed = claimed.has(group.id);
      const itemsLine = items.length ? items.map(item => `${item.name || '未命名物品'}${num(item.quantity) !== 1 ? ' ×' + fmt(item.quantity) : ''}${item.unit ? ' ' + item.unit : ''}`).join('、') : '—';
      return `<article class="starter-group-card ${isClaimed ? 'is-claimed' : ''}">
        <div class="starter-group-top"><span class="starter-group-name">${esc(group.label || '未命名物品组')}</span><span class="starter-group-count">${items.length} 件预设</span></div>
        <p class="starter-group-items">${esc(itemsLine)}</p>
        <div class="starter-group-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="claim-starter-group" data-group-id="${esc(group.id)}" ${isClaimed || !items.length ? 'disabled' : ''}>${icon(isClaimed ? 'check' : 'plus')}${isClaimed ? '已放入背包' : '一键放入背包'}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-starter-claimed" data-group-id="${esc(group.id)}" aria-pressed="${isClaimed}">${isClaimed ? '取消标记' : '标记已领'}</button>
        </div>
      </article>`;
    }).join('')}</div>`;
  }

  function renderStarterGearReminder() {
    if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
    if (current.starterGear.dismissed) return '';
    const guide = ITEM_TOOLS.getStarterGearGuide(current) || {};
    const claimed = starterClaimedSet();
    const cls = guide.cls || '';
    const originCount = Array.isArray(guide.originTraitItems) ? guide.originTraitItems.length : 0;
    if (!ui.starterGearExpanded) {
      let detail = '尚未选择职业';
      if (cls) {
        let totalGroups = 0;
        let claimedGroups = 0;
        if (guide.classGuide && guide.classGuide.pickMode === 'all') {
          const names = Array.isArray(guide.classGuide.fromClasses) && guide.classGuide.fromClasses.length ? guide.classGuide.fromClasses : starterClassNames();
          names.forEach(name => {
            const classGuide = starterGuideForClass(name);
            (Array.isArray(classGuide && classGuide.groups) ? classGuide.groups : []).forEach(group => {
              totalGroups += 1;
              if (claimed.has(group.id)) claimedGroups += 1;
            });
          });
        } else if (guide.classGuide) {
          const groups = Array.isArray(guide.classGuide.groups) ? guide.classGuide.groups : [];
          totalGroups = Number(guide.classGuide.pickCount) || groups.length;
          claimedGroups = groups.filter(group => claimed.has(group.id)).length;
        }
        detail = totalGroups ? `${cls}（已领 ${claimedGroups} / ${totalGroups} 组）` : cls;
      }
      if (originCount) detail += ` · 含 ${originCount} 项故乡特性物品`;
      const fullSummary = `建卡初始物品提醒 · ${detail}`;
      return `<section class="starter-gear-banner" id="starterGearPanel" aria-label="新建角色初始物品提醒">
        <div class="starter-gear-banner-main" title="${esc(fullSummary)}">
          <span class="starter-gear-banner-icon">${icon('bookmark')}</span>
          <span class="starter-gear-banner-text"><span class="starter-gear-banner-title">建卡初始物品提醒</span><span class="starter-gear-banner-sep"> · </span><span class="starter-gear-banner-detail">${esc(detail)}</span></span>
        </div>
        <div class="starter-gear-banner-actions">
          <button type="button" class="btn btn-soft btn-sm" data-action="expand-starter-gear">${icon('plus')}展开领取</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="dismiss-starter-gear">${icon('close')}不再提示</button>
        </div>
      </section>`;
    }
    let mainHtml = '';
    if (!cls) {
      mainHtml = `<div class="starter-empty-hint">${icon('info')}<div><p>还没有选择职业。前往「基础档案」选好职业后，这里会按规则书 1.1 列出可领取的开局物品；已收录的故乡特性附带物品仍可先领取。</p><button type="button" class="btn btn-soft btn-sm" data-action="go-profile">${icon('edit')}去基础档案选择职业</button></div></div>`;
    } else if (!guide.classGuide) {
      mainHtml = `<div class="starter-empty-hint">${icon('info')}<p>暂未收录「${esc(cls)}」的开局物品清单，请按规则书 1.1 手动添加。</p></div>`;
    } else if (guide.classGuide.pickMode === 'all') {
      const names = Array.isArray(guide.classGuide.fromClasses) && guide.classGuide.fromClasses.length ? guide.classGuide.fromClasses : starterClassNames();
      const activeTab = names.includes(ui.starterClassTab) ? ui.starterClassTab : names[0];
      ui.starterClassTab = activeTab;
      const claimedClassCount = names.filter(name => {
        const classGuide = starterGuideForClass(name);
        return classGuide && (classGuide.groups || []).some(group => claimed.has(group.id));
      }).length;
      const activeGuide = starterGuideForClass(activeTab);
      const tabsHtml = names.map(name => {
        const classGuide = starterGuideForClass(name);
        const classClaimed = classGuide && (classGuide.groups || []).some(group => claimed.has(group.id));
        return `<button type="button" class="starter-tab ${name === activeTab ? 'is-active' : ''} ${classClaimed ? 'is-claimed' : ''}" data-action="switch-starter-tab" data-class="${esc(name)}" role="tab" aria-selected="${name === activeTab}" aria-pressed="${name === activeTab}"><span>${esc(name)}</span><em class="starter-tab-state">${classClaimed ? '已领 1 项' : '未领'}</em></button>`;
      }).join('');
      mainHtml = `<div class="starter-head"><div><strong>超级使用者 · 六职业开局物品</strong><p>${esc(guide.classGuide.ruleText || '')}</p></div><span class="starter-progress ${claimedClassCount >= names.length ? 'is-complete' : ''}">已领取 ${claimedClassCount} / ${names.length} 项</span></div>
        <div class="starter-tabs" role="tablist" aria-label="切换职业查看初始物品">${tabsHtml}</div>
        <div class="starter-active-class"><strong>${esc(activeTab)}</strong><span>从 ${esc(activeTab)} 的开局清单中选择一项物品组领取（一组可能包含多件预设物品）。</span></div>
        ${activeGuide ? renderStarterGroupCards(activeGuide.groups || [], claimed) : '<div class="core-gear-empty">该职业暂无初始物品清单。</div>'}`;
    } else {
      const groups = Array.isArray(guide.classGuide.groups) ? guide.classGuide.groups : [];
      const claimedCount = groups.filter(group => claimed.has(group.id)).length;
      const pickCount = Number(guide.classGuide.pickCount) || groups.length;
      mainHtml = `<div class="starter-head"><div><strong>${esc(cls)} · 开局物品</strong><p>${esc(guide.classGuide.ruleText || '')}</p></div><span class="starter-progress ${claimedCount >= pickCount ? 'is-complete' : ''}">已领取 ${claimedCount} / ${pickCount} 组</span></div>${renderStarterGroupCards(groups, claimed)}`;
    }
    const originHtml = Array.isArray(guide.originTraitItems) && guide.originTraitItems.length
      ? `<div class="starter-origin-block"><div class="starter-origin-title"><h3>${icon('flag')}故乡特性附带初始物品</h3><span class="chip">${guide.originTraitItems.length} 项特性</span></div><div class="starter-origin-list">${guide.originTraitItems.map(trait => {
          const entries = originStarterEntries([trait]);
          return `<article class="starter-origin-card"><div class="starter-origin-head"><strong>${esc(trait.name)}</strong><span class="chip">${esc(trait.origin || '故乡特性')}</span></div>${trait.summary ? `<p>${esc(trait.summary)}</p>` : ''}<div class="starter-origin-items">${entries.map(entry => {
            const isClaimed = claimed.has(entry.key);
            return `<div class="starter-origin-item ${isClaimed ? 'is-claimed' : ''}"><div class="starter-origin-item-name"><strong>${esc(entry.label)}</strong><span>${esc(entry.item.name || '初始物品')}${num(entry.item.quantity) !== 1 ? ' ×' + fmt(entry.item.quantity) : ''}${entry.item.unit ? ' ' + entry.item.unit : ''}</span></div><div class="starter-origin-actions"><button type="button" class="btn btn-soft btn-sm" data-action="claim-origin-starter" data-origin-item-id="${esc(entry.key)}" ${isClaimed ? 'disabled' : ''}>${icon(isClaimed ? 'check' : 'plus')}${isClaimed ? '已放入背包' : '一键放入背包'}</button><button type="button" class="btn btn-ghost btn-sm" data-action="toggle-starter-claimed" data-origin-item-id="${esc(entry.key)}" aria-pressed="${isClaimed}">${isClaimed ? '取消标记' : '标记已领'}</button></div></div>`;
          }).join('')}</div></article>`;
        }).join('')}</div></div>`
      : '';
    return `<section class="panel starter-gear-panel" id="starterGearPanel" aria-label="新建角色初始物品领取提醒">
      <div class="starter-panel-head"><div><p class="panel-kicker">STARTER GEAR · RULEBOOK 1.1</p><h2 class="panel-title"><span class="title-icon">${icon('bookmark')}</span>${esc(uiLabel('UI-INV-STARTER-TITLE', '初始物品领取提醒'))}</h2></div><div class="starter-panel-head-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="collapse-starter-gear">${icon('close')}收起</button><button type="button" class="btn btn-soft btn-sm" data-action="dismiss-starter-gear">${icon('check')}我已领完 · 不再提示</button></div></div>
      ${mainHtml}
      ${originHtml}
      <div class="starter-panel-foot"><p class="starter-general-note">${esc(guide.generalNote || '')}</p><button type="button" class="btn btn-soft btn-sm" data-action="dismiss-starter-gear">${icon('check')}我已领完 · 不再提示</button><p class="starter-panel-copy">${esc(uiCopy('INV-10'))}</p></div>
    </section>`;
  }

  function terminalSlotLimitFor(c) {
    if (c && c.profile && c.profile.cls === '科技战士') return equipCapacityFor(c, 'keji');
    const settings = normalizeSkillSettings(c && c.skillSettings);
    if (Number.isInteger(settings.terminalSlots)) return Math.max(0, settings.terminalSlots);
    return Math.max(0, Number(TERMINAL_MECH.defaultSlots) || 4);
  }

  function terminalGearVisible(c) {
    if (!c) return false;
    const cls = c.profile && c.profile.cls;
    const level = parseLevel(c.profile && c.profile.level);
    const terminal = (c.classGear && c.classGear.terminal) || {};
    const accessories = Array.isArray(terminal.accessories) ? terminal.accessories : [];
    return (cls === '科技战士' && level >= 2) || accessories.length > 0 || Boolean(String(terminal.name || '').trim()) || Boolean(String(terminal.summary || '').trim());
  }

  function spiritGearVisible(c) {
    if (!c) return false;
    const cls = c.profile && c.profile.cls;
    const soul = (c.classGear && c.classGear.soulVessel) || {};
    return cls === '秘器师' || Boolean(String(soul.name || '').trim()) || Boolean(String(soul.effect || '').trim());
  }

  function powerArmorGearVisible(c) {
    if (!c) return false;
    const cls = c.profile && c.profile.cls;
    const level = parseLevel(c.profile && c.profile.level);
    const armor = (c.classGear && c.classGear.powerArmor) || {};
    return (cls === '超级使用者' && level >= 5) || Boolean(String(armor.prototype || '').trim()) || Boolean(String(armor.armorBonus || '').trim()) || Boolean(String(armor.appearance || '').trim());
  }

  function spiritCylinderCapacity(c) {
    const level = c && c.profile && c.profile.cls === '秘器师' ? classSkillLevel(c, '秘器师') : 0;
    return Math.max(1, level) * 10;
  }

  function renderClassGearCustomFields(target, fields, title = '自定义扩展栏目') {
    const safeTarget = target === 'powerArmor' ? 'powerArmor' : 'soulVessel';
    const list = Array.isArray(fields) ? fields : [];
    return `<div class="class-gear-fields-editor">
      <div class="class-gear-fields-head"><h4>${icon('scroll')}${esc(title)} <span class="chip">${list.length} 栏</span></h4><button type="button" class="btn btn-soft btn-sm" data-action="add-class-gear-field" data-target="${safeTarget}">${icon('plus')}添加栏目</button></div>
      ${list.length ? `<div class="custom-fields-editor">${list.map((field, index) => `<div class="custom-field-row">
        <input class="input" type="text" data-bind="classGear.${safeTarget}.fields.${index}.key" value="${esc(field.key || '')}" placeholder="栏目名" aria-label="${esc(title)}${index + 1}栏目名" maxlength="30">
        <input class="input" type="text" data-bind="classGear.${safeTarget}.fields.${index}.value" value="${esc(field.value || '')}" placeholder="栏目内容" aria-label="${esc(title)}${index + 1}栏目内容">
        <div class="custom-field-actions">
          <button type="button" class="icon-btn" data-action="move-class-gear-field" data-target="${safeTarget}" data-index="${index}" data-dir="-1" title="上移栏目" aria-label="上移第 ${index + 1} 栏" ${index === 0 ? 'disabled' : ''}>↑</button>
          <button type="button" class="icon-btn" data-action="move-class-gear-field" data-target="${safeTarget}" data-index="${index}" data-dir="1" title="下移栏目" aria-label="下移第 ${index + 1} 栏" ${index === list.length - 1 ? 'disabled' : ''}>↓</button>
          <button type="button" class="icon-btn danger" data-action="remove-class-gear-field" data-target="${safeTarget}" data-index="${index}" title="删除栏目" aria-label="删除第 ${index + 1} 栏">${icon('trash')}</button>
        </div>
      </div>`).join('')}</div>` : `<div class="core-gear-empty">还没有自定义栏目，点击「添加栏目」扩展记录。</div>`}
    </div>`;
  }

  function renderTerminalGearCard({ open = false, context = 'inventory' } = {}) {
    const gear = current.classGear || ITEM_TOOLS.defaultClassGear();
    const terminal = gear.terminal || {};
    const accessories = Array.isArray(terminal.accessories) ? terminal.accessories : [];
    const limit = terminalSlotLimitFor(current);
    return `<details class="core-gear-card terminal-gear-card ${context === 'skills' ? 'in-skills-panel' : ''}" ${open ? 'open' : ''}>
      <summary class="core-gear-summary">
        <span class="core-gear-summary-main"><span class="core-gear-badge">职业核心 · 双向同步</span><span class="core-gear-title">${icon('target')}<strong>个人战术终端</strong>${qualityBadgeHtml(terminal.quality)}</span></span>
        <span class="core-gear-summary-stats">${esc(String(terminal.name || '').trim() || '未命名终端')} · 预存序列栏位 ${fmt(limit)} · 配件 ${accessories.length} 件</span>
        <span class="core-gear-chevron">${icon('chevron')}</span>
      </summary>
      <div class="core-gear-body">
        <div class="core-gear-grid core-gear-grid-form">
          <label class="core-gear-field"><span>终端名称</span><input class="input" type="text" data-bind="classGear.terminal.name" value="${esc(terminal.name || '')}" placeholder="例：战术终端 · 鹰眼" maxlength="80" autocomplete="off"></label>
          <label class="core-gear-field"><span>品质</span><input class="input" type="text" list="itemQualityList" data-bind="classGear.terminal.quality" value="${esc(terminal.quality || '')}" placeholder="绿色 / 蓝色 / 紫色…" autocomplete="off"></label>
          <label class="core-gear-field core-gear-field-wide"><span>终端摘要</span><input class="input" type="text" data-bind="classGear.terminal.summary" value="${esc(terminal.summary || '')}" placeholder="一句话摘要" autocomplete="off"></label>
          <label class="core-gear-field core-gear-field-wide"><span>特性说明</span><textarea class="textarea" data-bind="classGear.terminal.features" placeholder="终端性能、限制与特性">${esc(terminal.features || '')}</textarea></label>
          <label class="core-gear-field core-gear-field-wide"><span>备注</span><textarea class="textarea" data-bind="classGear.terminal.notes" placeholder="其他记录">${esc(terminal.notes || '')}</textarea></label>
        </div>
        <div class="gear-slot-row">
          <div><span class="gear-slot-label">预存序列栏位</span><small>与技能页「职业核心」共用终端设置，调整会同步。</small></div>
          <div class="gear-slot-stepper">
            <button type="button" class="gear-step-btn" data-action="adjust-terminal-slots" data-delta="-1" aria-label="减少终端栏位" title="减少终端栏位" ${limit <= 0 ? 'disabled' : ''}>−</button>
            <span class="gear-slot-value">${fmt(limit)} 栏</span>
            <button type="button" class="gear-step-btn" data-action="adjust-terminal-slots" data-delta="1" aria-label="增加终端栏位" title="增加终端栏位" ${limit >= 99 ? 'disabled' : ''}>＋</button>
          </div>
        </div>
        <div class="gear-accessory-section">
          <div class="gear-accessory-head"><h3>${icon('bookmark')}终端配件 <span class="chip">${accessories.length} 件</span></h3><span class="gear-accessory-hint">勾选启用 / 停用</span></div>
          ${accessories.length ? `<div class="gear-accessory-list">${accessories.map((accessory, index) => `<div class="gear-accessory-row ${accessory.equipped ? '' : 'is-off'}">
            <label class="gear-accessory-toggle"><input type="checkbox" data-bind="classGear.terminal.accessories.${index}.equipped" ${accessory.equipped ? 'checked' : ''} aria-label="启用或停用终端配件${index + 1}"><span>启用</span></label>
            <div class="gear-accessory-fields">
              <input class="input" type="text" data-bind="classGear.terminal.accessories.${index}.name" value="${esc(accessory.name || '')}" placeholder="配件名称" aria-label="终端配件${index + 1}名称" autocomplete="off">
              <input class="input" type="text" list="itemQualityList" data-bind="classGear.terminal.accessories.${index}.quality" value="${esc(accessory.quality || '')}" placeholder="品质" aria-label="终端配件${index + 1}品质" autocomplete="off">
              <input class="input" type="text" data-bind="classGear.terminal.accessories.${index}.type" value="${esc(accessory.type || '')}" placeholder="类型" aria-label="终端配件${index + 1}类型" autocomplete="off">
              <textarea class="textarea" data-bind="classGear.terminal.accessories.${index}.effect" placeholder="配件效果说明" aria-label="终端配件${index + 1}效果">${esc(accessory.effect || '')}</textarea>
            </div>
            <button type="button" class="icon-btn danger" data-action="remove-terminal-accessory" data-id="${esc(accessory.id)}" title="删除这个配件" aria-label="删除终端配件${index + 1}">${icon('trash')}</button>
          </div>`).join('')}</div>` : `<div class="core-gear-empty">还没有终端配件，点击下方按钮记录第一个配件。</div>`}
          <div class="gear-accessory-foot"><button type="button" class="btn btn-soft btn-sm" data-action="add-terminal-accessory">${icon('plus')}添加终端配件</button></div>
        </div>
      </div>
    </details>`;
  }

  function renderSpiritCylinderGearCard({ open = false, context = 'inventory' } = {}) {
    const gear = current.classGear || ITEM_TOOLS.defaultClassGear();
    const cylinder = gear.spiritCylinder || {};
    const cap = spiritCylinderCapacity(current);
    const fragments = Math.max(0, num(cylinder.currentFragments));
    return `<details class="core-gear-card spirit-cylinder-card ${context === 'skills' ? 'in-skills-panel' : ''}" ${open ? 'open' : ''}>
      <summary class="core-gear-summary">
        <span class="core-gear-summary-main"><span class="core-gear-badge">职业核心 · 双向同步</span><span class="core-gear-title">${icon('spark')}<strong>铸灵筒</strong>${qualityBadgeHtml(cylinder.quality)}</span></span>
        <span class="core-gear-summary-stats">${esc(String(cylinder.name || '').trim() || '未命名铸灵筒')} · 碎灵 ${fmt(fragments)} / ${fmt(cap)}</span>
        <span class="core-gear-chevron">${icon('chevron')}</span>
      </summary>
      <div class="core-gear-body">
        <div class="gear-slot-row">
          <div><span class="gear-slot-label">碎灵数</span><small>上限随秘器师等级提升（每级 +10），当前上限 ${fmt(cap)}。</small></div>
          <div class="gear-slot-stepper">
            <button type="button" class="gear-step-btn" data-action="adjust-spirit-fragments" data-delta="-1" aria-label="减少碎灵数" title="减少碎灵数" ${fragments <= 0 ? 'disabled' : ''}>−</button>
            <span class="gear-slot-value">${fmt(fragments)} / ${fmt(cap)}</span>
            <button type="button" class="gear-step-btn" data-action="adjust-spirit-fragments" data-delta="1" aria-label="增加碎灵数" title="增加碎灵数" ${fragments >= cap ? 'disabled' : ''}>＋</button>
          </div>
        </div>
        <div class="core-gear-grid core-gear-grid-form">
          <label class="core-gear-field"><span>名称</span><input class="input" type="text" data-bind="classGear.spiritCylinder.name" value="${esc(cylinder.name || '')}" placeholder="铸灵筒名称" autocomplete="off"></label>
          <label class="core-gear-field"><span>品质</span><input class="input" type="text" list="itemQualityList" data-bind="classGear.spiritCylinder.quality" value="${esc(cylinder.quality || '')}" placeholder="品质" autocomplete="off"></label>
          <label class="core-gear-field core-gear-field-wide"><span>备注</span><textarea class="textarea" data-bind="classGear.spiritCylinder.notes" placeholder="铸灵筒的来历、外观或使用记录">${esc(cylinder.notes || '')}</textarea></label>
        </div>
      </div>
    </details>`;
  }

  function renderSoulVesselGearCard({ open = false, context = 'inventory' } = {}) {
    const gear = current.classGear || ITEM_TOOLS.defaultClassGear();
    const soul = gear.soulVessel || {};
    const level = current.profile && current.profile.cls === '秘器师' ? classSkillLevel(current, '秘器师') : Math.floor(parseLevel(current.profile && current.profile.level));
    const formed = level >= 5;
    return `<details class="core-gear-card soul-vessel-card ${context === 'skills' ? 'in-skills-panel' : ''}" ${open ? 'open' : ''}>
      <summary class="core-gear-summary">
        <span class="core-gear-summary-main"><span class="core-gear-badge">职业核心 · 双向同步</span><span class="core-gear-title">${icon('bookmark')}<strong>${formed ? '本命秘器' : '秘器雏形 · 5级成型'}</strong>${qualityBadgeHtml(soul.quality)}</span></span>
        <span class="core-gear-summary-stats">${esc(String(soul.name || '').trim() || '未命名秘器')}${soul.form ? ' · 形态：' + esc(soul.form) : ''}${soul.durability ? ' · 耐久：' + esc(soul.durability) : ''}</span>
        <span class="core-gear-chevron">${icon('chevron')}</span>
      </summary>
      <div class="core-gear-body">
        <div class="core-gear-grid core-gear-grid-form">
          <label class="core-gear-field"><span>名称</span><input class="input" type="text" data-bind="classGear.soulVessel.name" value="${esc(soul.name || '')}" placeholder="秘器名称" autocomplete="off"></label>
          <label class="core-gear-field"><span>品质</span><input class="input" type="text" list="itemQualityList" data-bind="classGear.soulVessel.quality" value="${esc(soul.quality || '')}" placeholder="品质" autocomplete="off"></label>
          <label class="core-gear-field"><span>雏形来源</span><input class="input" type="text" data-bind="classGear.soulVessel.prototype" value="${esc(soul.prototype || '')}" placeholder="雏形来源" autocomplete="off"></label>
          <label class="core-gear-field"><span>形态</span><input class="input" type="text" data-bind="classGear.soulVessel.form" value="${esc(soul.form || '')}" placeholder="形态" autocomplete="off"></label>
          <label class="core-gear-field"><span>耐久</span><input class="input" type="text" data-bind="classGear.soulVessel.durability" value="${esc(soul.durability || '')}" placeholder="耐久" autocomplete="off"></label>
          <label class="core-gear-field core-gear-field-wide"><span>核心效果</span><textarea class="textarea" data-bind="classGear.soulVessel.effect" placeholder="核心效果">${esc(soul.effect || '')}</textarea></label>
          <label class="core-gear-field core-gear-field-wide"><span>魂环 / 规则类能力</span><textarea class="textarea" data-bind="classGear.soulVessel.ruleAbility" placeholder="魂环与规则类能力">${esc(soul.ruleAbility || '')}</textarea></label>
          <label class="core-gear-field core-gear-field-wide"><span>备注</span><textarea class="textarea" data-bind="classGear.soulVessel.notes" placeholder="备注">${esc(soul.notes || '')}</textarea></label>
        </div>
        ${renderClassGearCustomFields('soulVessel', soul.fields, '本命秘器自定义扩展栏目')}
      </div>
    </details>`;
  }

  function renderSpiritGearCards({ open = false, context = 'inventory' } = {}) {
    return renderSpiritCylinderGearCard({ open, context }) + renderSoulVesselGearCard({ open, context });
  }

  function renderPowerArmorGearCard({ open = false, context = 'inventory' } = {}) {
    const gear = current.classGear || ITEM_TOOLS.defaultClassGear();
    const armor = gear.powerArmor || {};
    return `<details class="core-gear-card power-armor-card ${context === 'skills' ? 'in-skills-panel' : ''}" ${open ? 'open' : ''}>
      <summary class="core-gear-summary">
        <span class="core-gear-summary-main"><span class="core-gear-badge">职业核心 · 双向同步</span><span class="core-gear-title">${icon('shield')}<strong>私人专用作战装甲</strong>${qualityBadgeHtml(armor.quality)}</span></span>
        <span class="core-gear-summary-stats">${esc(String(armor.name || '').trim() || '未命名装甲')}${armor.prototype ? ' · 原型护甲：' + esc(armor.prototype) : ''}</span>
        <span class="core-gear-chevron">${icon('chevron')}</span>
      </summary>
      <div class="core-gear-body">
        <div class="core-gear-grid core-gear-grid-form">
          <label class="core-gear-field"><span>名称</span><input class="input" type="text" data-bind="classGear.powerArmor.name" value="${esc(armor.name || '')}" placeholder="作战装甲名称" autocomplete="off"></label>
          <label class="core-gear-field"><span>品质</span><input class="input" type="text" list="itemQualityList" data-bind="classGear.powerArmor.quality" value="${esc(armor.quality || '')}" placeholder="品质" autocomplete="off"></label>
          <label class="core-gear-field"><span>原型护甲</span><input class="input" type="text" data-bind="classGear.powerArmor.prototype" value="${esc(armor.prototype || '')}" placeholder="原型护甲" autocomplete="off"></label>
          <label class="core-gear-field"><span>增幅技能</span><input class="input" type="text" data-bind="classGear.powerArmor.boostedSkills" value="${esc(armor.boostedSkills || '')}" placeholder="增幅技能" autocomplete="off"></label>
          <label class="core-gear-field core-gear-field-wide"><span>专属强化效果</span><textarea class="textarea" data-bind="classGear.powerArmor.armorBonus" placeholder="专属强化效果">${esc(armor.armorBonus || '')}</textarea></label>
          <label class="core-gear-field core-gear-field-wide"><span>外型与换装视觉效果</span><textarea class="textarea" data-bind="classGear.powerArmor.appearance" placeholder="外型与换装视觉效果">${esc(armor.appearance || '')}</textarea></label>
          <label class="core-gear-field core-gear-field-wide"><span>备注</span><textarea class="textarea" data-bind="classGear.powerArmor.notes" placeholder="备注">${esc(armor.notes || '')}</textarea></label>
        </div>
        ${renderClassGearCustomFields('powerArmor', armor.fields, '作战装甲自定义扩展栏目')}
      </div>
    </details>`;
  }

  function renderCoreGearCardsForBackpack() {
    const cards = [];
    const settings = normalizeSkillSettings(current.skillSettings);
    const cls = current.profile && current.profile.cls;
    const hasMagic = cls === '魔法师' || Boolean(settings.magicCore) || settings.magicMarkers.length > 0;
    if (hasMagic) {
      const base = getMagicBase(settings);
      const bonus = magicBonusFor(current);
      const markerCap = magicMarkerCapacityFor(current);
      const markerOn = equippedMarkerCount(current);
      const baseSpells = skillsGrantedBy(current, 'base');
      const totalSpellSlots = classSkillLevel(current, '魔法师') + bonus;
      cards.push(`<details class="core-gear-card magic-base-gear" data-persist-open="core-gear:magic-base">
        <summary class="core-gear-summary"><span class="core-gear-summary-main"><span class="core-gear-badge">职业核心 · 双向同步</span><span class="core-gear-title">${icon('skills')}<strong>${esc(uiLabel('UI-SK-MAGIC-BASE-TITLE', '法术基盘'))}</strong><small>${esc(base.label)}</small></span></span><span class="core-gear-summary-stats">法术位加值 +${fmt(bonus)} · 普通标志物 ${markerOn} / ${markerCap} · 自带法术 ${baseSpells.length} 项</span><span class="core-gear-chevron">${icon('chevron')}</span></summary>
        <div class="core-gear-body">
          <div class="core-gear-grid">
            <div class="core-gear-stat"><span>底板</span><strong>${esc(base.label)}</strong></div>
            <div class="core-gear-stat"><span>法术位加值</span><strong>+${fmt(bonus)}</strong></div>
            <div class="core-gear-stat"><span>法术位总数</span><strong>${fmt(totalSpellSlots)}</strong></div>
            <div class="core-gear-stat"><span>普通标志物</span><strong>${markerOn} / ${markerCap}</strong></div>
            <div class="core-gear-stat"><span>自带法术</span><strong>${baseSpells.length} 项</strong></div>
          </div>
          ${baseSpells.length ? `<div class="core-gear-grant-list">${baseSpells.map(skill => `<button type="button" class="core-gear-grant-chip" data-action="open-skill" data-id="${esc(skill.id)}" title="在技能列表中查看这条底板自带法术">${icon('scroll')}<span>${esc(String(skill.name || '').trim() || '未命名法术')}</span></button>`).join('')}</div>` : `<div class="core-gear-empty">底板暂未记录自带法术；可在技能页解析或链接官方技能。</div>`}
          <div class="core-gear-actions"><button type="button" class="btn btn-soft btn-sm" data-action="go-skills">${icon('arrow')}前往技能页管理基盘</button></div>
        </div>
      </details>`);
      const markerCard = (marker, isCore) => {
        const active = isCore || marker.equipped !== false;
        const name = String(marker.name || '').trim() || (isCore ? '未命名核心标志物' : '未命名标志物');
        const spells = skillsGrantedBy(current, isCore ? 'core' : 'marker', marker.id);
        const enhancements = Array.isArray(marker.enhancements) ? marker.enhancements : [];
        return `<details class="core-gear-card magic-marker-gear ${active ? '' : 'is-standby'}" data-persist-open="core-gear:marker:${esc(marker.id)}">
          <summary class="core-gear-summary">
            <span class="core-gear-summary-main"><span class="core-gear-badge">职业核心 · 双向同步</span><span class="core-gear-title">${qualityBadgeHtml(marker.quality)}<strong>${esc(name)}</strong>${isCore ? '<span class="core-gear-pill core">始终装载</span>' : `<span class="core-gear-pill ${active ? 'on' : 'off'}">${active ? '已装载' : '未装载'}</span>`}</span></span>
            <span class="core-gear-summary-stats">${spells.length} 个法术 · ${enhancements.length} 条效果/增幅</span>
            <span class="core-gear-chevron">${icon('chevron')}</span>
          </summary>
          <div class="core-gear-body">
            <div class="core-gear-grid">
              <div class="core-gear-stat"><span>品质</span><strong>${esc(marker.quality || '未标品质')}</strong></div>
              <div class="core-gear-stat"><span>给予法术</span><strong>${spells.length} 项</strong></div>
              <div class="core-gear-stat"><span>效果 / 增幅</span><strong>${enhancements.length} 条</strong></div>
            </div>
            ${spells.length ? `<div class="core-gear-mini-list">${spells.map(skill => `<button type="button" class="core-gear-mini-item" data-action="open-skill" data-id="${esc(skill.id)}">${icon('scroll')}${esc(String(skill.name || '').trim() || '未命名法术')}</button>`).join('')}</div>` : ''}
            ${String(marker.description || '').trim() ? `<p class="core-gear-desc">${esc(marker.description)}</p>` : ''}
            <div class="core-gear-actions">
              ${isCore ? '' : `<button type="button" class="btn btn-soft btn-sm" data-action="toggle-marker-equipped" data-id="${esc(marker.id)}" aria-pressed="${active}">${active ? '卸下' : '装载'}</button>`}
              <button type="button" class="btn btn-primary btn-sm" data-action="edit-marker" data-id="${esc(marker.id)}">${icon('edit')}编辑标志物</button>
            </div>
          </div>
        </details>`;
      };
      if (settings.magicCore) cards.push(markerCard(settings.magicCore, true));
      settings.magicMarkers.forEach(marker => cards.push(markerCard(marker, false)));
    }
    if (terminalGearVisible(current)) cards.push(renderTerminalGearCard({ open: false, context: 'inventory' }));
    if (spiritGearVisible(current)) {
      cards.push(renderSpiritCylinderGearCard({ open: false, context: 'inventory' }));
      cards.push(renderSoulVesselGearCard({ open: false, context: 'inventory' }));
    }
    if (powerArmorGearVisible(current)) cards.push(renderPowerArmorGearCard({ open: false, context: 'inventory' }));
    if (!cards.length) return { html: '', count: 0 };
    const note = uiCopy('INV-12');
    return { html: `<div class="core-gear-stack" aria-label="${esc(uiLabel('UI-INV-CORE-GEAR', '职业核心装备'))}">${note ? `<p class="core-gear-sync-note">${icon('info')}${esc(note)}</p>` : ''}${cards.join('')}</div>`, count: cards.length };
  }

  // ------------------------------------------------------------------------
  // Inventory item columns: core columns and custom columns share one editor
  // ------------------------------------------------------------------------

  const ITEM_COLUMN_PLACEHOLDERS = {
    '品质': '白色 / 绿色 / 蓝色 / 紫色 / 金色 / 红色',
    '类型': '武器 / 防具 / 消耗品…',
    '售价': '自由填写金额或说明',
    '简介': '这件物品是什么',
    '效果': '效果、规则与数值',
    'PS': '备注、限制、PS',
  };
  const ITEM_MAX_COLUMNS = 40;

  function canonicalItemColumnName(value) {
    const raw = String(value ?? '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    if (raw.toLowerCase() === 'ps') return 'PS';
    if (raw === '备注' || raw === '备注 / PS' || raw === '备注/PS' || raw === '备注／PS' || raw === '附注') return 'PS';
    if (raw === '品级' || raw === '稀有度') return '品质';
    if (raw === '价格' || raw === '标价') return '售价';
    if (raw === '描述' || raw === '说明') return '简介';
    if (raw === '功能' || raw === '特性') return '效果';
    if (raw === '物品分类' || raw === '物品类型' || raw === '分类') return '类型';
    if (raw === '物品名称') return '名称';
    return raw;
  }

  function itemColumnCoreMeta(column) {
    const meta = ITEM_TOOLS.CORE_COLUMN_META;
    return meta && Object.prototype.hasOwnProperty.call(meta, column) ? meta[column] : null;
  }

  function findItemFieldEntry(item, column) {
    const fields = Array.isArray(item && item.fields) ? item.fields : [];
    for (let i = 0; i < fields.length; i += 1) {
      const field = fields[i];
      if (!field) continue;
      if (canonicalItemColumnName(field.key) === column) return field;
    }
    return null;
  }

  function readItemColumnValue(item, column) {
    if (!item) return '';
    const meta = itemColumnCoreMeta(column);
    if (meta) return String(item[meta.key] ?? '');
    const field = findItemFieldEntry(item, column);
    return field ? String(field.value ?? '') : '';
  }

  function writeItemColumnFields(item, column, value, fieldName = 'value') {
    if (!item) return;
    if (column === '数量') {
      if (fieldName === 'unit') { item.unit = String(value ?? ''); return; }
      if (fieldName === 'quantity') {
        const raw = String(value ?? '').trim();
        const number = raw === '' ? 1 : Number(raw);
        item.quantity = Number.isFinite(number) ? Math.max(0, number) : 1;
        return;
      }
    }
    const meta = itemColumnCoreMeta(column);
    if (meta) { item[meta.key] = String(value ?? ''); return; }
    if (!Array.isArray(item.fields)) item.fields = [];
    const entry = findItemFieldEntry(item, column);
    if (entry) entry.value = String(value ?? '');
    else item.fields.push({ key: column, value: String(value ?? '') });
  }

  function ensureItemActiveColumns(item) {
    const columns = ITEM_TOOLS.resolveItemColumns(item, current.itemFormats);
    item.activeColumns = columns.slice();
    return columns;
  }

  function syncItemFieldOrder(item) {
    if (!Array.isArray(item.fields)) return;
    const columns = Array.isArray(item.activeColumns) ? item.activeColumns : [];
    const buckets = new Map();
    item.fields.forEach(field => {
      if (!field || !field.key) return;
      const key = canonicalItemColumnName(field.key);
      if (!key) return;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(field);
    });
    const ordered = [];
    columns.forEach(column => {
      if (itemColumnCoreMeta(column)) return;
      const list = buckets.get(column);
      if (!list) return;
      ordered.push(...list);
      buckets.delete(column);
    });
    buckets.forEach(list => ordered.push(...list));
    item.fields = ordered;
  }

  function addItemColumn(item, rawName) {
    const column = canonicalItemColumnName(rawName);
    if (!column) return { ok: false, reason: 'empty' };
    if (column === '名称') return { ok: false, reason: 'name' };
    const columns = ensureItemActiveColumns(item);
    if (columns.includes(column)) return { ok: false, reason: 'duplicate', column };
    if (columns.length >= ITEM_MAX_COLUMNS) return { ok: false, reason: 'limit' };
    item.activeColumns = columns.concat(column);
    if (!itemColumnCoreMeta(column)) {
      if (!Array.isArray(item.fields)) item.fields = [];
      if (!findItemFieldEntry(item, column)) item.fields.push({ key: column, value: '' });
    }
    syncItemFieldOrder(item);
    return { ok: true, column };
  }

  function removeItemColumn(item, column) {
    const columns = ensureItemActiveColumns(item);
    if (!columns.includes(column)) return false;
    item.activeColumns = columns.filter(entry => entry !== column);
    if (column === '数量') {
      item.quantity = 1;
      item.unit = '';
    } else {
      const meta = itemColumnCoreMeta(column);
      if (meta) item[meta.key] = '';
      else if (Array.isArray(item.fields)) item.fields = item.fields.filter(field => !field || canonicalItemColumnName(field.key) !== column);
    }
    syncItemFieldOrder(item);
    return true;
  }

  function moveItemColumn(item, index, dir) {
    if (!dir) return false;
    const columns = ensureItemActiveColumns(item);
    const other = index + dir;
    if (!Number.isInteger(index) || index < 0 || index >= columns.length || other < 0 || other >= columns.length) return false;
    const next = columns.slice();
    const tmp = next[index];
    next[index] = next[other];
    next[other] = tmp;
    item.activeColumns = next;
    syncItemFieldOrder(item);
    return true;
  }

  function renameItemColumn(item, oldColumn, rawNewName) {
    const columns = ensureItemActiveColumns(item);
    if (!columns.includes(oldColumn)) return { ok: false, reason: 'missing' };
    if (itemColumnCoreMeta(oldColumn)) return { ok: false, reason: 'core' };
    const next = canonicalItemColumnName(rawNewName);
    if (!next) return { ok: false, reason: 'empty' };
    if (next === oldColumn) return { ok: true, column: oldColumn, unchanged: true };
    if (next === '名称') return { ok: false, reason: 'invalid' };
    if (columns.includes(next)) return { ok: false, reason: 'duplicate', column: next };
    const oldField = findItemFieldEntry(item, oldColumn);
    const oldValue = oldField ? oldField.value : '';
    item.activeColumns = columns.map(entry => entry === oldColumn ? next : entry);
    if (itemColumnCoreMeta(next)) {
      if (Array.isArray(item.fields)) item.fields = item.fields.filter(field => !field || canonicalItemColumnName(field.key) !== oldColumn);
      item[itemColumnCoreMeta(next).key] = oldValue;
    } else if (oldField) {
      oldField.key = next;
    } else {
      if (!Array.isArray(item.fields)) item.fields = [];
      item.fields.push({ key: next, value: oldValue });
    }
    syncItemFieldOrder(item);
    return { ok: true, column: next };
  }

  function commitItemColumnRename(target) {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'item') return;
    const ref = getInventoryItemRef(state.kind, state.id);
    if (!ref) return;
    const result = renameItemColumn(ref.item, target.dataset.itemColumn, target.value);
    if (!result.ok) {
      const messages = {
        empty: '栏目名不能为空。',
        duplicate: `已存在同名栏目「${result.column || target.value}」。`,
        core: '内置栏目不能改名。',
        missing: '这个栏目已经不存在了。',
        invalid: '不能使用这个栏目名。',
      };
      toast(messages[result.reason] || '栏目改名失败。', 'error', 3600);
      renderItemDialog();
      return;
    }
    if (result.unchanged) return;
    markChanged();
    renderRoute({ keepScroll: true });
    renderItemDialog();
    requestAnimationFrame(() => {
      const input = $$('#itemDialog [data-item-column]').find(node => node.dataset.itemColumn === result.column && (node.dataset.colField || 'value') === 'key');
      if (input) input.focus();
    });
  }

  function renderItemColumnValueInputs(item, column, mode = 'item') {
    const attr = mode === 'parse' ? 'data-parse-column' : 'data-item-column';
    const value = readItemColumnValue(item, column);
    if (column === '数量') {
      return `<div class="item-dyn-qty">
        <input class="input" type="number" min="0" step="0.01" inputmode="decimal" ${attr}="${esc(column)}" data-col-field="quantity" value="${esc(item.quantity)}" aria-label="数量" placeholder="1">
        <input class="input" type="text" ${attr}="${esc(column)}" data-col-field="unit" value="${esc(item.unit || '')}" aria-label="数量单位" placeholder="瓶 / 枚 / 件 / 套" maxlength="20" autocomplete="off">
      </div>`;
    }
    if (column === '品质') {
      return `<input class="input" type="text" list="itemQualityList" ${attr}="${esc(column)}" data-col-field="value" value="${esc(value)}" placeholder="${esc(ITEM_COLUMN_PLACEHOLDERS['品质'])}" aria-label="品质" autocomplete="off">`;
    }
    const placeholder = ITEM_COLUMN_PLACEHOLDERS[column] || '栏目内容';
    return `<textarea class="textarea textarea-auto item-dyn-textarea" rows="1" ${attr}="${esc(column)}" data-col-field="value" placeholder="${esc(placeholder)}" aria-label="${esc(column)}栏目内容">${esc(value)}</textarea>`;
  }

  function renderItemEditorColumnRow(item, column, index, total) {
    const custom = !itemColumnCoreMeta(column);
    const nameControl = custom
      ? `<input class="input item-dyn-name-input" type="text" data-item-column="${esc(column)}" data-col-field="key" value="${esc(column)}" placeholder="栏目名" aria-label="第 ${index + 1} 栏栏目名" maxlength="30" autocomplete="off">`
      : `<span class="item-dyn-name-fixed">${esc(column)}</span>`;
    return `<div class="item-dyn-row ${custom ? 'is-custom' : 'is-core'}" data-item-column-row="${esc(column)}">
      <div class="item-dyn-label">${nameControl}</div>
      <div class="item-dyn-value">${renderItemColumnValueInputs(item, column, 'item')}</div>
      <div class="item-dyn-actions">
        <button type="button" class="icon-btn" data-action="move-item-column" data-index="${index}" data-dir="-1" title="上移栏目" aria-label="上移${esc(column)}栏目" ${index === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="icon-btn" data-action="move-item-column" data-index="${index}" data-dir="1" title="下移栏目" aria-label="下移${esc(column)}栏目" ${index === total - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="icon-btn danger" data-action="remove-item-column" data-index="${index}" title="移出该栏" aria-label="移出${esc(column)}栏目">${icon('close')}</button>
      </div>
    </div>`;
  }

  function renderItemAddColumnBar(columns) {
    const existing = new Set(columns);
    const suggestions = (ITEM_TOOLS.QUICK_COLUMN_SUGGESTIONS || []).filter(column => !existing.has(column));
    return `<section class="item-add-column-section" aria-label="添加栏目">
      <div class="item-add-column-bar">
        <input id="itemNewColumnName" class="input" type="text" placeholder="自定义栏名，如：耐久度 / 重量 / 冷却" aria-label="新栏目名称" maxlength="30" autocomplete="off">
        <button type="button" class="btn btn-primary btn-sm" data-action="add-item-column">${icon('plus')}添加自定义栏目</button>
      </div>
      ${suggestions.length ? `<div class="item-quick-chips"><span class="item-quick-label">快捷添加</span>${suggestions.map(column => `<button type="button" class="item-quick-chip" data-action="quick-add-item-column" data-column="${esc(column)}">${icon('plus')}${esc(column)}</button>`).join('')}</div>` : ''}
      <div class="item-add-column-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-action="save-item-as-format">${icon('bookmark')}将当前栏目存为自定义模板</button>
        <span class="item-add-column-hint">添加后栏目会出现在上方；切换模板不会丢失已填内容。</span>
      </div>
    </section>`;
  }

  function renderInventoryItemCard(item, kind) {
    const isWarehouse = kind === 'warehouse';
    const format = ITEM_TOOLS.findItemFormat(item.formatCode, current.itemFormats);
    const columns = ITEM_TOOLS.resolveItemColumns(item, current.itemFormats);
    const originHelp = helpDetails('INV-04', { className: 'inventory-origin-help', title: '查看官方副本说明' });
    const priceStatus = item.priceStatus || '';
    const fieldChips = [];
    if (String(item.price || '').trim()) {
      const priceLabel = priceStatus === 'legacy_era' ? '旧时代标价' : priceStatus === 'non_monetary' ? '非卖品' : '售价';
      const flag = priceStatus === 'legacy_era' ? '<span class="item-price-flag">旧价</span>' : priceStatus === 'non_monetary' ? '<span class="item-price-flag">非卖品</span>' : '';
      fieldChips.push(`<span class="item-field-chip is-price is-${esc(priceStatus || 'current')}" title="${esc(item.priceNote || '')}"><b>${priceLabel}：</b>${esc(item.price)}${flag}</span>`);
    }
    (Array.isArray(item.fields) ? item.fields : []).forEach(field => {
      const key = String(field && field.key || '').trim();
      const value = String(field && field.value || '').trim();
      if (!key && !value) return;
      if (key && itemColumnCoreMeta(canonicalItemColumnName(key))) return;
      fieldChips.push(`<span class="item-field-chip"><b>${esc(key || '栏目')}：</b>${esc(value || '—')}</span>`);
    });
    const sections = [];
    if (String(item.summary || '').trim()) sections.push({ key: 'summary', label: '简介', icon: 'scroll', value: item.summary });
    if (String(item.effect || '').trim()) sections.push({ key: 'effect', label: '效果', icon: 'spark', value: item.effect });
    if (String(item.notes || '').trim()) sections.push({ key: 'notes', label: '备注 / PS', icon: 'bookmark', value: item.notes });
    if (!sections.length && String(item.description || '').trim()) {
      const preview = ITEM_TOOLS.buildItemPreviewText(item) || String(item.description).trim();
      sections.push({ key: 'legacy', label: '旧版说明预览', icon: 'scroll', value: preview });
    }
    const name = String(item.name || '').trim() || '未命名物品';
    const hasDetails = Boolean(fieldChips.length || sections.length);
    const isOpen = hasDetails && Boolean(ui.openInventoryItems && ui.openInventoryItems[item.id]);
    const previewSource = sections.length
      ? sections[0].value
      : (String(item.price || '').trim() ? `售价 ${item.price}` : '');
    const previewText = String(previewSource || '').replace(/\s+/g, ' ').trim();
    const titleInner = `${qualityBadgeHtml(item.quality)}<strong>${esc(name)}</strong>${item.type ? `<span class="item-type-tag">${esc(item.type)}</span>` : ''}${format && format.code !== 'blank' ? `<span class="item-format-tag">${esc(format.name)}</span>` : ''}${item.officialItemId ? `<span class="inventory-origin-tag">官方副本</span>` : ''}`;
    const titleHtml = hasDetails
      ? `<div class="item-card-title"><button type="button" class="item-card-toggle" data-action="toggle-inventory-item" data-id="${esc(item.id)}" aria-expanded="${isOpen}" title="${isOpen ? '点击收起物品详情' : '点击展开物品详情'}"><span class="item-card-toggle-main">${titleInner}</span><span class="item-card-chevron" aria-hidden="true">${icon('chevron')}</span></button>${item.officialItemId ? originHelp : ''}</div>`
      : `<div class="item-card-title">${titleInner}${item.officialItemId ? originHelp : ''}</div>`;
    return `<article class="inventory-item item-summary-card ${item.officialItemId ? 'official-copy' : ''} ${hasDetails ? 'has-details' : ''} ${isOpen ? 'is-open' : ''}" data-item-id="${esc(item.id)}" ${item.officialItemId ? `data-official-item-id="${esc(item.officialItemId)}"` : ''}>
      <div class="item-card-head">
        ${titleHtml}
        <div class="item-card-actions">
          ${columns.includes('数量') ? `<span class="item-qty-stepper" aria-label="数量步进">
            <button type="button" data-action="adjust-item-qty" data-kind="${kind}" data-id="${esc(item.id)}" data-delta="-1" aria-label="减少${esc(name)}数量" title="减少数量">−</button>
            <span class="item-qty-stepper-value">${fmt(item.quantity)}${item.unit ? ' ' + esc(item.unit) : ''}</span>
            <button type="button" data-action="adjust-item-qty" data-kind="${kind}" data-id="${esc(item.id)}" data-delta="1" aria-label="增加${esc(name)}数量" title="增加数量">＋</button>
          </span>` : ''}
          <button type="button" class="btn btn-ghost btn-sm item-desktop-action" data-action="move-inventory-item" data-kind="${kind}" data-id="${esc(item.id)}">${isWarehouse ? uiLabel('UI-INV-MOVE-BACKPACK', '移至背包') : uiLabel('UI-INV-MOVE-WAREHOUSE', '移至仓库')}</button>
          <button type="button" class="btn btn-ghost btn-sm item-desktop-action" data-action="workshop-send-item" data-kind="${kind}" data-id="${esc(item.id)}">${icon('upload')}${esc(uiLabel('UI-WS-SEND-ITEM', '发到工坊'))}</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="edit-inventory-item" data-kind="${kind}" data-id="${esc(item.id)}">${icon('edit')}编辑</button>
          <button type="button" class="btn btn-ghost btn-sm item-danger-btn item-desktop-action" data-action="remove-inventory-item" data-kind="${kind}" data-id="${esc(item.id)}">${icon('trash')}${esc(uiLabel('UI-BTN-DELETE', '删除'))}</button>
          <details class="item-more-menu">
            <summary class="icon-btn item-more-trigger" aria-label="更多物品操作" title="更多操作">${icon('more')}</summary>
            <div class="item-more-popover" role="menu">
              <button type="button" class="item-more-item" role="menuitem" data-action="move-inventory-item" data-kind="${kind}" data-id="${esc(item.id)}">${isWarehouse ? uiLabel('UI-INV-MOVE-BACKPACK', '移至背包') : uiLabel('UI-INV-MOVE-WAREHOUSE', '移至仓库')}</button>
              <button type="button" class="item-more-item" role="menuitem" data-action="workshop-send-item" data-kind="${kind}" data-id="${esc(item.id)}">${icon('upload')}${esc(uiLabel('UI-WS-SEND-ITEM', '发到工坊'))}</button>
              <button type="button" class="item-more-item danger" role="menuitem" data-action="remove-inventory-item" data-kind="${kind}" data-id="${esc(item.id)}">${icon('trash')}${esc(uiLabel('UI-BTN-DELETE', '删除'))}</button>
            </div>
          </details>
        </div>
      </div>
      ${hasDetails && previewText ? `<button type="button" class="item-card-preview" data-action="toggle-inventory-item" data-id="${esc(item.id)}" ${isOpen ? 'hidden' : ''} title="点击展开物品详情">${esc(previewText)}</button>` : ''}
      ${hasDetails ? `<div class="item-card-body" ${isOpen ? '' : 'hidden'}>
        ${fieldChips.length ? `<div class="item-field-chips">${fieldChips.join('')}</div>` : ''}
        ${sections.length ? `<div class="item-card-sections">${sections.map(section => `<section class="item-card-section is-${section.key}"><h4>${icon(section.icon)}${section.label}</h4><p>${esc(section.value)}</p></section>`).join('')}</div>` : ''}
      </div>` : ''}
    </article>`;
  }

  function getInventoryItemRef(kind, id) {
    if (kind !== 'backpack' && kind !== 'warehouse') return null;
    const list = current.inventory && current.inventory[kind];
    if (!Array.isArray(list)) return null;
    const index = list.findIndex(item => item && item.id === id);
    if (index < 0) return null;
    return { kind, list, index, item: list[index] };
  }

  function openItemDialog(kind, id) {
    const ref = getInventoryItemRef(kind, id);
    if (!ref) return;
    ui.itemEditor = { mode: 'item', kind, id };
    renderItemDialog();
    const dialog = $('#itemDialog');
    if (dialog && !dialog.open) dialog.showModal();
    requestAnimationFrame(() => { const nameInput = $('#itemDialog [data-item-dialog-name="true"]'); if (nameInput) nameInput.focus(); });
  }

  function openFormatManagerDialog() {
    ui.itemEditor = { mode: 'formats', editingId: null };
    renderItemDialog();
    const dialog = $('#itemDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  function renderItemEditorDialogHtml(ref) {
    const { kind, index, item } = ref;
    const base = `inventory.${kind}.${index}`;
    const formats = ITEM_TOOLS.allItemFormats(current.itemFormats);
    const format = ITEM_TOOLS.findItemFormat(item.formatCode, current.itemFormats);
    const selectedCode = format.builtin ? format.code : format.id;
    const columns = ITEM_TOOLS.resolveItemColumns(item, current.itemFormats);
    const isWarehouse = kind === 'warehouse';
    const priceStatus = item.priceStatus || '';
    const sourceBits = [];
    if (item.officialItemId) sourceBits.push('官方副本 · 物品 ID：' + item.officialItemId);
    if (item.sourceNote) sourceBits.push('来源：' + item.sourceNote);
    if (priceStatus === 'legacy_era' || priceStatus === 'non_monetary') {
      const label = priceStatus === 'legacy_era' ? '旧时代标价' : '非卖品 / 非货币标价';
      sourceBits.push(label + (item.priceNote ? '：' + item.priceNote : ''));
    }
    const sourceHtml = sourceBits.length ? `<section class="item-dialog-source" aria-label="来源提示"><h3>${icon('info')}来源提示（只读）</h3>${sourceBits.map(bit => `<p>${esc(bit)}</p>`).join('')}</section>` : '';
    const legacyHtml = String(item.description || '').trim() ? `<details class="item-legacy-description"><summary>${icon('scroll')}兼容旧说明原文（可查看 / 编辑）</summary><textarea class="textarea" data-bind="${base}.description" placeholder="旧版整段说明">${esc(item.description)}</textarea></details>` : '';
    const formatOptions = `<option value="blank" ${selectedCode === 'blank' ? 'selected' : ''}>未选模板 · 空白</option>` + formats.map(fmt => { const value = fmt.builtin ? fmt.code : fmt.id; return `<option value="${esc(value)}" ${value === selectedCode ? 'selected' : ''}>${esc(fmt.name)}${fmt.builtin ? '' : '（自定义）'}</option>`; }).join('');
    return `<div class="modal-card item-dialog-card">
      <div class="modal-head">
        <div><p class="eyebrow">ITEM EDITOR · 物品编辑</p><h2>${icon('edit')}${esc(String(item.name || '').trim() || uiLabel('UI-INV-ITEM-EDIT-TITLE', '编辑物品'))}</h2><p>${esc(uiCopy('INV-11', 0))}</p></div>
        <div class="item-dialog-head-actions">
          <button type="button" class="btn btn-soft btn-sm" data-action="open-item-parse" data-mode="apply" data-kind="${kind}" data-id="${esc(item.id)}">${icon('spark')}粘贴原文解析</button>
          <button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭物品编辑">${icon('close')}</button>
        </div>
      </div>
      <div class="modal-body item-dialog-body">
        <div class="item-format-bar">
          <label class="field item-format-select"><span class="field-label">${esc(uiLabel('UI-INV-FORMAT-LABEL', '物品模板'))}</span><select class="select" id="itemFormatSelect" data-action="change-item-format" aria-label="物品模板">${formatOptions}</select></label>
          <span class="item-format-hint">${esc(uiCopy('INV-11', 1))}</span>
        </div>
        <div class="field item-name-field">
          <label class="field-label" for="itemDialogName">名称</label>
          <input id="itemDialogName" class="input" type="text" data-item-dialog-name="true" data-bind="${base}.name" value="${esc(item.name)}" placeholder="物品名称" maxlength="100" autocomplete="off">
        </div>
        ${columns.length ? `<div class="item-dyn-list" aria-label="已选栏目">${columns.map((column, columnIndex) => renderItemEditorColumnRow(item, column, columnIndex, columns.length)).join('')}</div>` : ''}
        ${renderItemAddColumnBar(columns)}
        <div class="field linkage-targets-field"><label for="itemLinkageTargets">可联动强化的技能/特征（可选）</label><input id="itemLinkageTargets" class="input" type="text" maxlength="300" data-bind="${base}.linkageTargets" value="${esc(item.linkageTargets || '')}" placeholder="例如：拳脚、圣诞、苍蓝圣诞的静谧（留空则自动按效果文本识别）" autocomplete="off"></div>
        ${sourceHtml}
        ${legacyHtml}
        ${itemQualityDatalistHtml()}
      </div>
      <div class="modal-foot">
        <span class="skill-foot-note">${icon('check')}即时保存到角色卡 · ${esc(format.name)}${columns.length ? ` · ${columns.length} 栏` : ''}</span>
        <div class="item-dialog-foot-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="move-inventory-item" data-kind="${kind}" data-id="${esc(item.id)}">${isWarehouse ? uiLabel('UI-INV-MOVE-BACKPACK', '移至背包') : uiLabel('UI-INV-MOVE-WAREHOUSE', '移至仓库')}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="workshop-send-item" data-kind="${kind}" data-id="${esc(item.id)}">${icon('upload')}${esc(uiLabel('UI-WS-SEND-ITEM', '发到工坊'))}</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${icon('check')}${esc(uiLabel('UI-BTN-DONE', '完成'))}</button>
        </div>
      </div>
    </div>`;
  }

  function renderFormatManagerDialogHtml() {
    const builtins = ITEM_TOOLS.allItemFormats([]);
    const custom = Array.isArray(current.itemFormats) ? current.itemFormats : [];
    const editingId = ui.itemEditor && ui.itemEditor.editingId;
    return `<div class="modal-card item-dialog-card format-manager-card">
      <div class="modal-head">
        <div><p class="eyebrow">ITEM FORMATS · 自定义物品格式</p><h2>${icon('bookmark')}${esc(uiLabel('UI-INV-FORMAT-TITLE', '物品格式管理'))}</h2><p>${esc(uiCopy('INV-11', 0))}</p></div>
        <button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭格式管理">${icon('close')}</button>
      </div>
      <div class="modal-body item-dialog-body">
        <p class="format-manager-note">${icon('info')}<span>${esc(uiCopy('INV-11', 1))}</span></p>
        <section class="format-manager-section">
          <div class="format-manager-head"><h3>${esc(uiLabel('UI-INV-FORMAT-BUILTIN', '内置标准格式'))} <span class="chip">${builtins.length} 套</span></h3><span class="format-manager-sub">只读 · 新建物品或切换格式时带出栏目</span></div>
          <div class="format-manager-list">${builtins.map(fmt => { const cols = Array.isArray(fmt.columns) ? fmt.columns : []; return `<article class="format-card is-builtin"><div class="format-card-head"><strong>${esc(fmt.name)}</strong><span class="chip">内置</span></div>${cols.length ? `<div class="format-card-fields">${cols.map(key => `<span class="format-field-chip">${esc(key)}</span>`).join('')}</div>` : `<p class="format-card-empty">空白模板 · 仅名称，按需添加栏目</p>`}</article>`; }).join('')}</div>
        </section>
        <section class="format-manager-section">
          <div class="format-manager-head"><h3>${esc(uiLabel('UI-INV-FORMAT-CUSTOM', '我的自定义格式'))} <span class="chip">${custom.length} 套</span></h3><button type="button" class="btn btn-primary btn-sm" data-action="add-custom-format">${icon('plus')}${esc(uiLabel('UI-INV-FORMAT-NEW', '新建自定义格式'))}</button></div>
          <p class="format-manager-extra-note">${icon('info')}自定义格式只显示你填写的栏目，不会强加多余字段。</p>
          ${custom.length ? `<div class="format-manager-list">${custom.map((fmt, index) => `<article class="format-card ${editingId === fmt.id ? 'is-editing' : ''}" data-format-id="${esc(fmt.id)}">
            <div class="format-card-head"><strong>${esc(fmt.name || '未命名格式')}</strong><button type="button" class="icon-btn danger" data-action="remove-custom-format" data-id="${esc(fmt.id)}" title="删除这个自定义格式" aria-label="删除自定义格式 ${esc(fmt.name || '')}">${icon('trash')}</button></div>
            <input class="input format-name-input" type="text" data-bind="itemFormats.${index}.name" value="${esc(fmt.name || '')}" placeholder="自定义格式名称" aria-label="自定义格式${index + 1}名称" maxlength="30" autocomplete="off">
            <div class="format-card-fields">${(Array.isArray(fmt.fields) ? fmt.fields : []).map((field, fieldIndex) => `<span class="format-field-row"><input class="input" type="text" data-bind="itemFormats.${index}.fields.${fieldIndex}" value="${esc(field || '')}" placeholder="默认栏目名" aria-label="格式${index + 1}第${fieldIndex + 1}栏" maxlength="20" autocomplete="off"><button type="button" class="icon-btn" data-action="remove-custom-format-field" data-index="${index}" data-field-index="${fieldIndex}" title="删除这个栏目" aria-label="删除默认栏目">${icon('close')}</button></span>`).join('')}</div>
            <div class="format-card-actions"><button type="button" class="btn btn-soft btn-sm" data-action="add-custom-format-field" data-index="${index}">${icon('plus')}添加默认栏目</button><button type="button" class="btn btn-ghost btn-sm" data-action="workshop-send-format" data-id="${esc(fmt.id)}">${icon('upload')}${esc(uiLabel('UI-WS-SEND-FORMAT', '发到工坊'))}</button><span class="format-card-hint">最多 30 栏</span></div>
          </article>`).join('')}</div>` : `<div class="core-gear-empty format-empty">还没有自定义格式。点击「新建自定义格式」，或在编辑物品时把当前栏目存为格式。</div>`}
        </section>
      </div>
      <div class="modal-foot">
        <span class="skill-foot-note">${icon('check')}共 ${custom.length} 套自定义格式 · 已即时保存</span>
        <div class="item-dialog-foot-actions"><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${icon('check')}${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div>
      </div>
    </div>`;
  }

  function renderItemParseDialogHtml() {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'parse') return '';
    const apply = state.parseMode === 'apply';
    const kind = state.kind === 'warehouse' ? 'warehouse' : 'backpack';
    const kindLabel = kind === 'warehouse' ? '仓库' : '背包';
    const formats = ITEM_TOOLS.allItemFormats(current.itemFormats);
    const formatOptions = [
      `<option value="" ${!state.formatChoice ? 'selected' : ''}>自动识别</option>`,
      `<option value="blank" ${state.formatChoice === 'blank' ? 'selected' : ''}>空白（仅保留解析出的栏目）</option>`,
    ].concat(formats.map(fmt => {
      const value = fmt.builtin ? fmt.code : fmt.id;
      return `<option value="${esc(value)}" ${state.formatChoice === value ? 'selected' : ''}>${esc(fmt.name)}${fmt.builtin ? '' : '（自定义）'}</option>`;
    })).join('');
    const parsed = state.parsed;
    const detected = parsed && parsed.detected ? parsed.detected : null;
    let detectLine = '';
    if (detected) {
      if (detected.code && detected.code !== 'blank') {
        detectLine = detected.confident
          ? `已识别为：${detected.name}`
          : `可能是「${detected.name}」，请核对；可在下拉里改选后重新解析`;
      } else {
        detectLine = '未命中固定模板，已按原文栏目保留';
      }
    }
    const warnings = parsed && Array.isArray(parsed.warnings) ? parsed.warnings : [];
    const columns = parsed && Array.isArray(parsed.columns) ? parsed.columns : [];
    const preview = parsed ? `<section class="item-parse-preview">
        <div class="item-parse-preview-head"><div><p class="panel-kicker">PARSED PREVIEW · 解析预览</p><h3>${icon('scroll')}可编辑的物品栏目</h3></div><span class="chip chip-teal">${columns.length} 栏</span></div>
        ${warnings.length ? `<div class="item-parse-warnings" role="status">${icon('info')}<div>${warnings.map(warning => `<p>${esc(warning)}</p>`).join('')}</div></div>` : `<div class="item-parse-ok">${icon('check')}<span>已解析出 ${columns.length} 个栏目，请核对。</span></div>`}
        <div class="field item-parse-name-field"><label class="field-label" for="itemParseDraftName">名称</label><input id="itemParseDraftName" class="input" type="text" data-parse-name="true" value="${esc(parsed.item.name)}" placeholder="物品名称" maxlength="100" autocomplete="off"></div>
        <div class="item-dyn-list item-parse-list">
          ${columns.length ? columns.map(column => `<div class="item-dyn-row item-parse-row" data-parse-row="${esc(column)}">
            <div class="item-dyn-label"><span class="item-dyn-name-fixed">${esc(column)}</span></div>
            <div class="item-dyn-value">${renderItemColumnValueInputs(parsed.item, column, 'parse')}</div>
            <div class="item-dyn-actions"><button type="button" class="icon-btn danger" data-action="remove-parse-column" data-column="${esc(column)}" title="移出该栏" aria-label="移出${esc(column)}栏目">${icon('close')}</button></div>
          </div>`).join('') : `<p class="item-parse-empty">这次没有解析出可编辑的栏目，可以直接确认名称后放入，或补充原文后重新解析。</p>`}
        </div>
      </section>` : '';
    const disabled = parsed ? '' : ' disabled';
    return `<div class="modal-card item-dialog-card item-parse-card">
      <div class="modal-head">
        <div><p class="eyebrow">PASTE &amp; PARSE · 物品原文解析</p><h2>${apply ? esc(uiLabel('UI-INV-PARSE-TITLE-APPLY', '粘贴原文，重新解析这项物品')) : esc(uiLabel('UI-INV-PARSE-TITLE-CREATE', '粘贴物品原文，解析成物品栏目'))}</h2><p>${esc(copyOr('INV-13', 0, '粘贴一条完整的物品原文，会自动识别模板并拆分栏目；预览里只会列出本次解析出内容的栏目，确认前可以再改选模板或补填。'))}</p></div>
        <div class="item-dialog-head-actions"><button type="button" class="icon-btn" data-action="close-dialog" aria-label="关闭物品原文解析">${icon('close')}</button></div>
      </div>
      <div class="modal-body item-dialog-body item-parse-body">
        <div class="field">
          <label class="field-label" for="itemParseText">物品原文</label>
          <textarea id="itemParseText" class="textarea item-parse-text" spellcheck="false" placeholder="例：【小还丹】&#10;（绿色品质）&#10;类型：消耗品&#10;售价：120 时空币&#10;数量：3 瓶&#10;简介：……&#10;效果：……&#10;&#10;例：【巴雷特 M82A1】&#10;类型：枪械&#10;专精需求：……&#10;基础命中率：……&#10;伤害：……">${esc(state.text || '')}</textarea>
          <p class="field-hint">${esc(copyOr('INV-13', 1, '没有显式「效果」标签时，简介后面的动作或特性段落会暂归入「效果」；个别无法识别的正文会保留在效果或简介里并给出提示，不会丢弃文字。'))}</p>
        </div>
        <div class="item-parse-controls">
          <label class="field item-parse-format"><span class="field-label">按哪个模板解析</span><select id="itemParseFormat" class="select">${formatOptions}</select></label>
          <button type="button" class="btn btn-primary btn-sm" data-action="parse-item-raw">${icon('spark')}${parsed ? esc(uiLabel('UI-INV-REPARSE-BTN', '重新解析原文')) : esc(uiLabel('UI-INV-PARSE-BTN', '解析原文并预览'))}</button>
          ${detectLine ? `<span class="item-parse-detect">${esc(detectLine)}</span>` : ''}
        </div>
        ${preview}
      </div>
      <div class="modal-foot">
        <span class="skill-foot-note">${icon('info')}${esc(apply ? '确认后会覆盖名称与解析出的栏目；原物品 ID 与官方关联会保留。' : `确认后会创建一件新物品并放入${kindLabel}。`)}</span>
        <div class="item-dialog-foot-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="cancel-item-parse">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="confirm-item-parse"${disabled}>${icon('check')}${apply ? esc(uiLabel('UI-INV-PARSE-OVERWRITE', '确认覆盖当前物品')) : esc(uiLabel('UI-INV-PARSE-CREATE', '确认放入' + kindLabel, { 位置: kindLabel }))}</button>
        </div>
      </div>
    </div>`;
  }

  function openItemParseDialog({ mode = 'create', kind = 'backpack', id = null, formatChoice = '' } = {}) {
    ui.itemEditor = {
      mode: 'parse',
      parseMode: mode === 'apply' ? 'apply' : 'create',
      kind: kind === 'warehouse' ? 'warehouse' : 'backpack',
      id: id || null,
      formatChoice: formatChoice || '',
      text: '',
      parsed: null,
    };
    renderItemDialog();
    const dialog = $('#itemDialog');
    if (dialog && !dialog.open) dialog.showModal();
    requestAnimationFrame(() => $('#itemParseText')?.focus());
  }

  function parseItemRaw() {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'parse') return;
    const textarea = $('#itemParseText');
    const source = textarea ? textarea.value : (state.text || '');
    state.text = source;
    const select = $('#itemParseFormat');
    if (select) state.formatChoice = select.value || '';
    if (!String(source || '').trim()) {
      state.parsed = null;
      renderItemDialog();
      toast('请先粘贴物品原文，再点解析。', 'error', 3600);
      return;
    }
    if (!ITEM_TOOLS.parseItemText) { toast('物品原文解析模块没有加载。', 'error', 3600); return; }
    const parsed = ITEM_TOOLS.parseItemText(source, state.formatChoice || '', current.itemFormats);
    state.parsed = parsed;
    renderItemDialog();
    requestAnimationFrame(() => {
      const nameInput = $('#itemParseDraftName');
      if (nameInput && !nameInput.value.trim()) nameInput.focus();
    });
    toast(parsed.warnings && parsed.warnings.length
      ? `已解析并生成预览，有 ${parsed.warnings.length} 条提示；可直接在预览里修改。`
      : '原文解析完成，已生成可编辑的栏目；请核对后确认。', 'success', 3200);
  }

  function cancelItemParse() {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'parse') return;
    if (state.parseMode === 'apply' && state.id) {
      openItemDialog(state.kind === 'warehouse' ? 'warehouse' : 'backpack', state.id);
      return;
    }
    ui.itemEditor = null;
    const dialog = $('#itemDialog');
    if (dialog && dialog.open) dialog.close('dismiss');
  }

  function removeParseColumn(column) {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'parse' || !state.parsed) return;
    removeItemColumn(state.parsed.item, column);
    state.parsed.columns = ITEM_TOOLS.resolveItemColumns(state.parsed.item, current.itemFormats);
    renderItemDialog();
  }

  function confirmItemParse() {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'parse' || !state.parsed) return;
    const draft = state.parsed.item;
    const nameInput = $('#itemParseDraftName');
    if (nameInput) draft.name = nameInput.value;
    $$('#itemDialog [data-parse-column]').forEach(el => {
      writeItemColumnFields(draft, el.dataset.parseColumn, el.value, el.dataset.colField || 'value');
    });
    const name = String(draft.name || '').trim();
    if (!name) {
      toast('请填写物品名称后再确认。', 'error', 3600);
      $('#itemParseDraftName')?.focus();
      return;
    }
    const kind = state.kind === 'warehouse' ? 'warehouse' : 'backpack';
    const kindLabel = kind === 'warehouse' ? '仓库' : '背包';
    const columns = ITEM_TOOLS.resolveItemColumns(draft, current.itemFormats);
    const payload = { ...draft, name, activeColumns: columns };
    if (state.parseMode === 'apply') {
      const ref = getInventoryItemRef(kind, state.id);
      if (!ref) { toast('原物品已不存在，无法覆盖。', 'error', 3600); return; }
      const original = ref.item;
      const next = ITEM_TOOLS.normalizeInventoryItem({
        ...payload,
        id: original.id,
        officialItemId: original.officialItemId || '',
      }, uid);
      ref.list[ref.index] = next;
      markChanged();
      renderRoute({ keepScroll: true });
      openItemDialog(kind, original.id);
      toast(`已用原文覆盖「${name}」的名称与栏目`, 'success', 3800);
      return;
    }
    const created = ITEM_TOOLS.normalizeInventoryItem({ ...payload, id: uid('item') }, uid);
    if (!Array.isArray(current.inventory[kind])) current.inventory[kind] = [];
    current.inventory[kind].push(created);
    markChanged();
    ui.itemEditor = null;
    const dialog = $('#itemDialog');
    if (dialog && dialog.open) dialog.close('saved');
    renderRoute({ keepScroll: true });
    toast(`已放入${kindLabel}：「${name}」`, 'success', 3600);
  }

  function renderItemDialog() {
    const dialog = $('#itemDialog');
    if (!dialog) return;
    const state = ui.itemEditor;
    if (!state) { dialog.innerHTML = ''; return; }
    if (state.mode === 'formats') {
      dialog.innerHTML = renderFormatManagerDialogHtml();
      requestAnimationFrame(() => autoGrowAll(dialog));
      return;
    }
    if (state.mode === 'parse') {
      dialog.innerHTML = renderItemParseDialogHtml();
      requestAnimationFrame(() => autoGrowAll(dialog));
      return;
    }
    if (state.mode === 'item') {
      const ref = getInventoryItemRef(state.kind, state.id);
      if (!ref) {
        dialog.innerHTML = `<div class="modal-card item-dialog-card"><div class="modal-head"><div><p class="eyebrow">ITEM EDITOR</p><h2>物品已不存在</h2><p>这件物品可能已删除或移动。</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div><div class="modal-foot"><span class="skill-foot-note">${icon('info')}请关闭弹窗后重试</span><div class="item-dialog-foot-actions"><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div></div></div>`;
        return;
      }
      dialog.innerHTML = renderItemEditorDialogHtml(ref);
      requestAnimationFrame(() => autoGrowAll(dialog));
    }
  }

  function applyItemFormatChange(value) {
    const state = ui.itemEditor;
    if (!state || state.mode !== 'item') return;
    const ref = getInventoryItemRef(state.kind, state.id);
    if (!ref) return;
    const synced = ITEM_TOOLS.syncItemFieldsForFormat(ref.item, value, current.itemFormats);
    ref.list[ref.index] = { ...ref.item, ...synced, id: ref.item.id };
    markChanged();
    renderRoute({ keepScroll: true });
    renderItemDialog();
    const match = ITEM_TOOLS.findItemFormat(value, current.itemFormats);
    if (match) toast(`已切换到「${match.name}」格式，原有栏目内容已保留`);
  }

  function moveInventoryItem(kind, id) {
    const ref = getInventoryItemRef(kind, id);
    if (!ref) return null;
    const otherKind = kind === 'backpack' ? 'warehouse' : 'backpack';
    if (!Array.isArray(current.inventory[otherKind])) current.inventory[otherKind] = [];
    ref.list.splice(ref.index, 1);
    current.inventory[otherKind].push(ref.item);
    if (ui.itemEditor && ui.itemEditor.mode === 'item' && ui.itemEditor.id === id) ui.itemEditor.kind = otherKind;
    markChanged();
    renderRoute({ keepScroll: true });
    if (ui.itemEditor && ui.itemEditor.mode === 'item' && ui.itemEditor.id === id) renderItemDialog();
    toast(`已将「${String(ref.item.name || '').trim() || '未命名物品'}」移至${otherKind === 'backpack' ? '背包' : '仓库'}`);
    return otherKind;
  }

  function adjustItemQuantity(kind, id, delta) {
    const ref = getInventoryItemRef(kind, id);
    if (!ref || !delta) return;
    const next = Math.max(0, round(num(ref.item.quantity) + delta));
    if (next === ref.item.quantity) return;
    ref.item.quantity = ITEM_TOOLS.normalizeInventoryItem({ ...ref.item, quantity: next }, uid).quantity;
    markChanged();
    renderRoute({ keepScroll: true });
    if (ui.itemEditor && ui.itemEditor.mode === 'item' && ui.itemEditor.id === id) renderItemDialog();
  }

  function renderInventoryPanel(kind, title) {
    const items = Array.isArray(current.inventory[kind]) ? current.inventory[kind] : [];
    const isWarehouse = kind === 'warehouse';
    const emptyLine = uiCopyLine('INV-02', isWarehouse ? 1 : 0);
    const core = kind === 'backpack' ? renderCoreGearCardsForBackpack() : { html: '', count: 0 };
    const itemHtml = items.map(item => renderInventoryItemCard(item, kind)).join('');
    return `<section class="panel inventory-panel ${isWarehouse ? 'warehouse-panel' : 'backpack-panel'}">
      <div class="inventory-panel-head">
        <div class="inventory-panel-title"><span class="bag-icon ${isWarehouse ? 'warehouse' : ''}">${icon('inventory')}</span>${title}<span class="inventory-count" data-live="count.${kind}">${items.length} 件</span>${kind === 'backpack' && core.count ? `<span class="chip chip-gold core-gear-count">含 ${core.count} 件职业核心</span>` : ''}</div>
        <div class="inventory-panel-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="open-format-manager">${icon('bookmark')}${esc(uiLabel('UI-INV-MANAGE-FORMATS', '管理格式'))}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="open-item-parse" data-mode="create" data-kind="${kind}">${icon('spark')}${esc(uiLabel('UI-INV-PASTE-RAW', '粘贴原文'))}</button>
          <button type="button" class="btn btn-soft btn-sm" data-action="add-inventory-item" data-kind="${kind}">${icon('plus')}${esc(uiLabel('UI-INV-ADD-ITEM', '添加物品'))}</button>
        </div>
      </div>
      ${core.html}
      ${items.length ? `<div class="item-list">${itemHtml}</div>` : `<div class="empty-state inventory-empty"><div class="empty-icon">${icon('inventory')}</div>${emptyLine ? `<p>${esc(emptyLine)}</p>` : ''}<button type="button" class="btn btn-soft btn-sm" data-action="add-inventory-item" data-kind="${kind}">${icon('plus')}${esc(uiLabel('UI-INV-ADD-FIRST-ITEM', '添加第一件物品'))}</button></div>`}
    </section>`;
  }

  function renderInventory() {
    const d = computeCharacter(current);
    const hasReminder = current.starterGear && !current.starterGear.dismissed;
    const tab = ui.inventoryTab === 'ledger' || ui.inventoryTab === 'warehouse' ? ui.inventoryTab : 'backpack';
    const isLedger = tab === 'ledger';
    const backpackCount = Array.isArray(current.inventory.backpack) ? current.inventory.backpack.length : 0;
    const warehouseCount = Array.isArray(current.inventory.warehouse) ? current.inventory.warehouse.length : 0;
    const tabsHtml = `<div class="inventory-tabs" role="tablist" aria-label="行囊账本分区">
      <button type="button" class="inv-tab inv-tab-desktop ${!isLedger ? 'is-active' : ''}" role="tab" aria-selected="${!isLedger}" data-action="switch-inventory-tab" data-tab="backpack">${icon('inventory')}<span>${esc(uiLabel('UI-INV-TAB-BOTH', '背包与仓库'))}</span></button>
      <button type="button" class="inv-tab inv-tab-mobile ${tab === 'backpack' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'backpack'}" data-action="switch-inventory-tab" data-tab="backpack">${icon('inventory')}<span>${esc(uiLabel('UI-INV-TAB-BACKPACK', '背包'))}</span><em class="inv-tab-count" data-live="count.backpack">${backpackCount} 件</em></button>
      <button type="button" class="inv-tab inv-tab-mobile ${tab === 'warehouse' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'warehouse'}" data-action="switch-inventory-tab" data-tab="warehouse">${icon('bookmark')}<span>${esc(uiLabel('UI-INV-TAB-WAREHOUSE', '仓库'))}</span><em class="inv-tab-count" data-live="count.warehouse">${warehouseCount} 件</em></button>
      <button type="button" class="inv-tab inv-tab-ledger ${isLedger ? 'is-active' : ''}" role="tab" aria-selected="${isLedger}" data-action="switch-inventory-tab" data-tab="ledger">${icon('coin')}<span class="inv-tab-label-desktop">${esc(uiLabel('UI-INV-TAB-LEDGER', '账本与资源'))}</span><span class="inv-tab-label-mobile">${esc(uiLabel('UI-INV-TAB-LEDGER-MOBILE', '账本资源'))}</span></button>
    </div>`;
    const bodyHtml = isLedger
      ? `<section aria-label="时空币与幕间资源"><div class="section-block-head"><div><h2>${icon('coin')}${esc(uiLabel('UI-INV-SEC-RESOURCES', '时空币与幕间资源'))}</h2></div></div><div class="resource-grid">${renderResourceCards(d)}</div></section>`
      : `<section aria-label="背包与仓库"><div class="section-block-head"><div><h2>${icon('inventory')}${esc(uiLabel('UI-INV-TAB-BOTH', '背包与仓库'))}</h2></div></div><div class="inventory-columns tab-${tab}">
          ${renderInventoryPanel('backpack', uiLabel('UI-INV-PANEL-BACKPACK', '背包'))}
          ${renderInventoryPanel('warehouse', uiLabel('UI-INV-PANEL-WAREHOUSE', '仓库'))}
        </div></section>`;
    return `<section class="page page-inventory">
      ${pageHead(uiLabel('UI-INV-PAGE-EYEBROW', 'INVENTORY & LEDGER'), uiLabel('UI-INV-PAGE-TITLE', '行囊账本'), 'INV-01', `<button type="button" class="btn btn-soft ${hasReminder ? 'is-active' : ''}" data-action="toggle-starter-gear">${icon('bookmark')}${esc(uiLabel('UI-INV-STARTER-BUTTON', '初始物品提醒'))}</button><button type="button" class="btn btn-ghost" data-action="go-items">${icon('inventory')}${esc(uiLabel('UI-INV-BROWSE-ITEMS', '浏览官方物品库'))}</button>`)}
      ${itemQualityDatalistHtml()}
      ${renderResourceStrip(d)}
      ${renderStarterGearReminder()}
      ${tabsHtml}
      ${bodyHtml}
    </section>`;
  }

  // ------------------------------------------------------------------------
  // Relations
  // ------------------------------------------------------------------------

  function renderRelations() {
    const d = computeCharacter(current);
    const r02 = [0, 1, 2, 3].map(line => uiCopyLine('REL-02', line));
    const relationsTab = ui.relationsMobileTab === 'grudges' ? 'grudges' : 'allies';
    const relationsMobileTabs = `<div class="mobile-section-tabs relations-mobile-tabs" role="tablist" aria-label="人际关系分区">
      <button type="button" class="mobile-section-tab ${relationsTab === 'allies' ? 'is-active' : ''}" role="tab" aria-selected="${relationsTab === 'allies'}" data-action="switch-relations-tab" data-tab="allies">${esc(uiLabel('UI-REL-TAB-ALLIES', '人脉'))} (${d.counts.allies})</button>
      <button type="button" class="mobile-section-tab ${relationsTab === 'grudges' ? 'is-active' : ''}" role="tab" aria-selected="${relationsTab === 'grudges'}" data-action="switch-relations-tab" data-tab="grudges">${esc(uiLabel('UI-REL-TAB-GRUDGES', '怨缠'))} (${d.counts.grudges})</button>
    </div>`;
    const definitions = [
      { kind: 'allies', title: uiLabel('UI-REL-SEC-ALLIES', '人脉'), className: 'ally', iconName: 'relations', countKey: 'count.allies', emptyTitle: uiLabel('UI-REL-EMPTY-ALLIES', '人脉名单还是空的'), summaryPlaceholder: r02[2] },
      { kind: 'grudges', title: uiLabel('UI-REL-SEC-GRUDGES', '怨缠'), className: 'grudge', iconName: 'heart', countKey: 'count.grudges', emptyTitle: uiLabel('UI-REL-EMPTY-GRUDGES', '暂无怨缠'), summaryPlaceholder: r02[3] },
    ];
    return `<section class="page page-relations">
      ${pageHead(uiLabel('UI-REL-PAGE-EYEBROW', 'CONNECTIONS'), uiLabel('UI-REL-PAGE-TITLE', '人际关系'), 'REL-01')}
      ${relationsMobileTabs}
      <div class="relations-columns mobile-tab-${relationsTab}">
        ${definitions.map(def => {
          const list = current.relations[def.kind];
          const cards = list.map((rel, index) => `<article class="relation-card">
            <div class="relation-card-top"><input class="input rel-name" type="text" data-bind="relations.${def.kind}.${index}.name" value="${esc(rel.name)}" placeholder="${esc(r02[0])}" aria-label="${def.title}${index + 1}姓名" maxlength="80"><input class="input rel-relation" type="text" data-bind="relations.${def.kind}.${index}.relation" value="${esc(rel.relation)}" placeholder="${esc(r02[1])}" aria-label="${def.title}${index + 1}关系" maxlength="80"><button type="button" class="icon-btn" data-action="remove-relation" data-kind="${def.kind}" data-id="${esc(rel.id)}" aria-label="移除${esc(rel.name || '这条关系')}" title="移除这条关系">${icon('trash')}</button></div>
            <textarea class="textarea" data-bind="relations.${def.kind}.${index}.summary" placeholder="${esc(def.summaryPlaceholder)}">${esc(rel.summary)}</textarea>
          </article>`).join('');
          return `<section class="panel relation-panel ${def.className}">
            <div class="relation-head"><div class="relation-title"><span class="relation-mark">${icon(def.iconName)}</span><div><h2>${def.title} <span class="relation-count" data-live="${def.countKey}">${d.counts[def.kind]} 位</span></h2></div></div><button type="button" class="btn btn-soft btn-sm" data-action="add-relation" data-kind="${def.kind}">${icon('plus')}${def.kind === 'allies' ? esc(uiLabel('UI-REL-ADD-ALLIES', '添加人脉')) : esc(uiLabel('UI-REL-ADD-GRUDGES', '添加怨缠'))}</button></div>
            ${list.length ? `<div class="relation-list">${cards}</div>` : `<div class="empty-state relation-empty"><div class="empty-icon">${icon(def.iconName)}</div><h3>${def.emptyTitle}</h3><button type="button" class="btn btn-soft btn-sm" data-action="add-relation" data-kind="${def.kind}">${icon('plus')}${esc(uiLabel('UI-REL-FIRST', '写下第一段关系'))}</button></div>`}
          </section>`;
        }).join('')}
      </div>
    </section>`;
  }

  // ------------------------------------------------------------------------
  // Dialogs: stat sources & resource ledgers
  // ------------------------------------------------------------------------

  function vitalFieldKey(kind) {
    return kind === 'hp' ? 'currentHp' : kind === 'sp' ? 'currentSp' : kind === 'qi' ? 'currentQi' : 'currentIntelligence';
  }

  function vitalKindOfEditor(kind) {
    return kind === 'extraHp' ? 'hp' : kind === 'extraSp' ? 'sp' : kind === 'extraQi' ? 'qi' : kind === 'currentIntelligence' ? 'intelligence' : null;
  }

  /** 同步生命值/精神力/智力调整弹窗里的输入值与按钮可用状态（上限变动时也调用）。 */
  function syncVitalDialog(kind) {
    if (!ui.statEditor || vitalKindOfEditor(ui.statEditor.kind) !== kind) return;
    const input = $('#vitalCurrentInput');
    const d = computeCharacter(current);
    const v = d[kind];
    const ceiling = v.total ?? v.max;
    if (input) {
      input.max = String(ceiling);
      input.value = inputNum(v.current);
    }
    $$('#statDialog [data-vital-step]').forEach(btn => {
      const delta = Number(btn.dataset.vitalStep) || 0;
      btn.disabled = delta < 0 ? v.current <= 0 : v.current >= ceiling;
    });
    const fullBtn = $('#statDialog [data-action="set-vital-full"]');
    if (fullBtn) {
      fullBtn.disabled = v.current >= ceiling;
    }
    const qiRecoverBtn = $('#statDialog [data-action="recover-qi-one"]');
    if (qiRecoverBtn) qiRecoverBtn.disabled = v.current >= ceiling;
    if (kind === 'intelligence') {
      const shortBtn = $('#statDialog [data-action="rest-intelligence-short"]');
      if (shortBtn) shortBtn.disabled = v.spent <= 0;
      const longBtn = $('#statDialog [data-action="rest-intelligence-long"]');
      if (longBtn) longBtn.disabled = v.spent <= 0;
      const spent = $('#statDialog [data-live="intelligence.spent"]');
      if (spent) spent.textContent = fmt(v.spent);
    }
  }

  /**
   * 修改当前可消耗的生命值/精神力。输入被夹到 0…上限；达到上限时记回 null（未消耗），
   * 这样以后上限提升也会自然回满。上限本身只由派生公式（含技能代价）决定，绝不由这里改动。
   */
  function applyVitalCurrent(kind, value, { full = false } = {}) {
    const d = computeCharacter(current);
    const v = d[kind];
    if (!v || ((kind === 'intelligence' || kind === 'qi') && !v.enabled)) return false;
    const ceiling = v.total ?? v.max;
    let stored = null;
    if (!full && value !== null && value !== undefined && value !== '') {
      const n = Number(value);
      if (!Number.isFinite(n)) return false;
      const clamped = Math.min(ceiling, Math.max(0, n));
      stored = Math.abs(clamped - ceiling) < 1e-9 ? null : round(clamped);
    }
    current[vitalFieldKey(kind)] = stored;
    markChanged();
    syncVitalDialog(kind);
    clearVitalFeedback();
    return true;
  }

  function renderVitalEditorHTML(info, vital) {
    const kind = info.vitalKey;
    const ceiling = vital.total ?? vital.max;
    const isIntelligence = kind === 'intelligence';
    const isQi = kind === 'qi';
    let note = '';
    if (!isIntelligence && !isQi) {
      const rule = uiCopy('B-02', 0, { 上限名称: info.limitLabel, 代价: fmt(vital.cost) });
      note = vital.cost > 0 ? rule : rule.replace(/；[^；]*$/, '。');
    }
    const defaultFeedback = uiCopy('B-01');
    return `<div class="vital-editor ${kind}" role="group" aria-label="${esc(info.limitLabel)}：当前${esc(info.title)} / 上限">
      <div class="vital-editor-top">
        <div class="vital-editor-figure">
          <span class="vital-editor-caption">当前${esc(info.title)} / ${esc(info.limitLabel)}</span>
          <strong class="vital-editor-number"><span data-live="${kind}.current">${fmt(vital.current)}</span><span class="vs-slash">/</span><span data-live="${kind}.${isIntelligence ? 'max' : 'total'}">${fmt(ceiling)}</span></strong>
        </div>
        <div class="vital-editor-controls">
          <label class="vital-editor-field" for="vitalCurrentInput"><span class="vital-editor-field-label">${esc(uiLabel('UI-ATTR-STAT-ADJUST-CURRENT', '调整当前值'))}</span>
            <span class="vital-stepper">
              <button type="button" class="vital-step" data-action="adjust-vital-current" data-kind="${kind}" data-delta="-1" data-vital-step="-1" aria-label="消耗 1 点${esc(info.title)}" title="消耗 1 点" ${vital.current <= 0 ? 'disabled' : ''}>−</button>
              ${isIntelligence
                ? `<input id="vitalCurrentInput" class="input input-number" type="number" min="0" max="${ceiling}" step="any" inputmode="decimal" value="${inputNum(vital.current)}" aria-label="${esc(info.title)}当前值，可直接输入，范围 0 到 ${ceiling}">`
                : `<input id="vitalCurrentInput" class="input vital-current-formula" type="text" autocomplete="off" spellcheck="false" maxlength="500" value="${inputNum(vital.current)}" aria-label="${esc(info.title)}当前值，可输入数字或算式，例如 (当前+10)*2 或 -敏捷，结果范围 0 到 ${ceiling}">`}
              <button type="button" class="vital-step" data-action="adjust-vital-current" data-kind="${kind}" data-delta="1" data-vital-step="1" aria-label="回复 1 点${esc(info.title)}" title="回复 1 点" ${vital.current >= ceiling ? 'disabled' : ''}>＋</button>
            </span>
          </label>
          <button type="button" class="btn btn-soft btn-sm vital-full-btn" data-action="set-vital-full" data-kind="${kind}" ${vital.current >= ceiling ? 'disabled' : ''} title="${esc(uiCopy('B-05'))}">${esc(uiLabel('UI-ATTR-STAT-FULL', '回满'))}</button>
        </div>
      </div>
      ${isIntelligence ? '' : `<div id="vitalFormulaFeedback" class="formula-feedback vital-formula-feedback" aria-live="polite">${defaultFeedback ? `<span class="formula-detail">${esc(defaultFeedback)}</span>` : ''}</div>`}
      ${isIntelligence ? `<div class="int-rest-row"><span class="int-rest-label">${icon('spark')}休息恢复 <small>已消耗 <b data-live="intelligence.spent">${fmt(vital.spent)}</b></small></span><div class="int-rest-actions"><button type="button" class="btn btn-soft btn-sm int-rest-btn" data-action="rest-intelligence-short" ${vital.spent <= 0 ? 'disabled' : ''} title="${esc(uiCopy('B-06'))}">${esc(uiLabel('UI-SK-SHORT-REST', '短休 · 恢复已消耗的一半'))}</button><button type="button" class="btn btn-primary btn-sm int-rest-btn" data-action="rest-intelligence-long" ${vital.spent <= 0 ? 'disabled' : ''} title="长休：把当前智力回满">${esc(uiLabel('UI-SK-LONG-REST', '长休 · 回满'))}</button></div></div>` : ''}
      ${isQi ? `<div class="qi-rest-row"><span class="qi-rest-label">${icon('spark')}调息恢复 <small>基础 <b data-live="qi.base">${fmt(vital.base)}</b> · 额外 <b data-live="qi.extra">${fmt(vital.extra)}</b> · 已消耗 <b data-live="qi.spent">${fmt(vital.spent)}</b></small></span><div class="qi-rest-actions"><button type="button" class="btn btn-soft btn-sm qi-rest-btn" data-action="recover-qi-one" ${vital.current >= ceiling ? 'disabled' : ''} title="每 2 小时可调息恢复 1 点气">${esc(uiLabel('UI-ATTR-STAT-QI-REST', '调息恢复 +1 点（每 2 小时）'))}</button><button type="button" class="btn btn-primary btn-sm qi-rest-btn" data-action="set-vital-full" data-kind="qi" ${vital.current >= ceiling ? 'disabled' : ''}>${esc(uiLabel('UI-ATTR-STAT-FULL', '回满'))}</button></div></div>` : ''}
      ${note ? `<p class="vital-editor-note">${icon('info')}<span>${esc(note)}</span></p>` : ''}
    </div>`;
  }

  function renderStatDialog() {
    const info = getStatEditorInfo();
    const dialog = $('#statDialog');
    if (!info) { dialog.innerHTML = ''; return; }
    const isVital = Boolean(info.vitalKey);
    const d = computeCharacter(current);
    const vital = isVital ? d[info.vitalKey] : null;
    if (info.currentOnly) {
      const intelligenceIntro = uiCopy('B-07');
      dialog.innerHTML = `<div class="modal-card">
        <div class="modal-head"><div><p class="eyebrow">INTELLIGENCE POOL · 当前 / 上限</p><h2>${esc(uiLabel('UI-ATTR-STAT-ADJUST', '调整「智力」'))}</h2>${intelligenceIntro ? `<p>${esc(intelligenceIntro)}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
        <div class="modal-body">${renderVitalEditorHTML(info, vital)}</div>
        <div class="modal-foot"><span class="skill-foot-note">${icon('check')}修改即时生效并自动保存</span><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div>
      </div>`;
      return;
    }
    const target = statEditorTarget(info);
    const bonusHtml = renderSkillBonusRows(target, d);
    const total = sum(info.items.map(item => item.value)) + skillBonusTotalFor(target, d);
    const rows = info.items.map((item, index) => {
      if (item.auto === true) {
        return `<div class="item-row auto-row" title="${esc(uiCopy('A-08'))}">
          <span class="item-auto-name">${icon('spark')}<span>${esc(item.name)}</span></span>
          <span class="item-auto-value">${item.value > 0 ? '+' : ''}${fmt(item.value)}</span>
          <span class="item-auto-badge">自动</span>
        </div>`;
      }
      const valuePath = `${info.path}.${index}`;
      return `<div class="stat-edit-row">
      <input class="input" type="text" data-bind="${info.path}.${index}.name" value="${esc(item.name)}" placeholder="${esc(uiCopy('B-13', isVital ? 0 : 1))}" aria-label="${esc(info.title)}${isVital ? '上限' : ''}来源${index + 1}名称">
      ${formulaInputHTML(item, valuePath, `${info.title}${isVital ? '上限' : ''}来源${index + 1}数值或算式`, uiCopy('A-04'))}
      <button type="button" class="icon-btn" data-action="remove-stat-item" data-index="${index}" title="移除这一项来源" aria-label="移除来源${index + 1}">${icon('trash')}</button>
      ${formulaFeedbackHTML(d, valuePath)}
    </div>`;
    }).join('');
    const vitalIntro = isVital
      ? (info.vitalKey === 'qi' ? uiCopy('QI-02') : uiCopy('B-08', 0, { 上限名称: info.limitLabel, 名称: info.title }))
      : '';
    const sourceIntro = isVital ? '' : (info.hint || uiCopy('B-09', 0, { 属性名称: info.title }));
    const vitalEyebrow = info.vitalKey === 'hp' ? 'HIT POINTS' : info.vitalKey === 'sp' ? 'SPIRIT POINTS' : info.vitalKey === 'qi' ? 'QI · SHIJIN' : 'INTELLIGENCE POOL';
    const head = isVital
      ? `<div class="modal-head"><div><p class="eyebrow">${vitalEyebrow} · 当前 / 上限</p><h2>${esc(uiLabel('UI-ATTR-STAT-ADJUST', '调整「' + info.title + '」', { 名称: info.title }))}</h2>${vitalIntro ? `<p>${esc(vitalIntro)}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>`
      : `<div class="modal-head"><div><p class="eyebrow">SOURCE BREAKDOWN</p><h2>${info.hint ? esc(uiLabel('UI-ATTR-STAT-EDIT', '编辑「' + info.title + '」', { 名称: info.title })) : esc(uiLabel('UI-ATTR-STAT-EDIT-SOURCE', '编辑「' + info.title + '」的来源', { 名称: info.title }))}</h2>${sourceIntro ? `<p>${esc(sourceIntro)}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>`;
    const b10 = (uiCopy('B-10', isVital ? 0 : 1) || '').split('\n');
    const splitB10 = text => {
      const raw = String(text || '');
      const cut = raw.indexOf('（');
      return { main: cut > 0 ? raw.slice(0, cut) : raw, sub: cut > 0 ? raw.slice(cut) : '' };
    };
    const totalLabel = splitB10(b10[0]);
    const sectionLabel = splitB10(b10[1]);
    const totalBarInner = `${totalLabel.main ? `<span>${esc(totalLabel.main)}</span>` : ''}<strong data-live="editor.total">${fmt(total)}</strong>${totalLabel.sub ? `<small>${esc(totalLabel.sub)}</small>` : ''}`;
    const sectionBar = sectionLabel.main ? `<div class="modal-section-label">${esc(sectionLabel.main)}${sectionLabel.sub ? `<span>${esc(sectionLabel.sub)}</span>` : ''}</div>` : '';
    const bodyTop = isVital
      ? `${renderVitalEditorHTML(info, vital)}
        <div class="modal-total-bar vital-source-total">${totalBarInner}</div>
        ${sectionBar}`
      : `<div class="modal-total-bar">${totalBarInner}</div>
        ${sectionBar}`;
    const emptyCopy = isVital ? uiCopy('B-11') : uiCopy('B-12');
    dialog.innerHTML = `<div class="modal-card">
      ${head}
      <div class="modal-body">
        ${bodyTop}
        <div class="stat-edit-list">${rows}${bonusHtml}${!rows && !bonusHtml ? (emptyCopy ? `<div class="empty-inline modal-empty">${icon('info')}<span>${esc(emptyCopy)}</span></div>` : '') : ''}</div>
        <div class="modal-add-wrap"><button type="button" class="btn btn-soft btn-sm" data-action="add-stat-item">${icon('plus')}${isVital ? (info.vitalKey === 'qi' ? uiLabel('UI-ATTR-STAT-ADD-QI-SOURCE', '添加额外气上限来源') : uiLabel('UI-ATTR-STAT-ADD-LIMIT-SOURCE', '添加上限来源')) : uiLabel('UI-ATTR-STAT-ADD-SOURCE', '添加来源项目')}</button></div>
        ${renderFormulaHelp(d)}
      </div>
      <div class="modal-foot"><span class="skill-foot-note">${icon('check')}修改即时生效并自动保存</span><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div>
    </div>`;
  }

  function formulaIssueSignature(issue) {
    return `${issue.path}|${issue.code}|${issue.message}`;
  }

  function findFormulaFeedback(path) {
    return $$('[data-formula-status]').find(el => el.dataset.formulaStatus === path) || null;
  }

  /** Try a source formula against a cloned card; no model writes happen here. */
  function previewFormulaText(text, path) {
    const d = computeCharacter(current);
    const catalog = FORMULA.buildCatalog(current);
    const prepared = FORMULA.prepareFormula(text, catalog, d.referenceValues);
    if (!prepared.ok) return { ok: false, error: prepared.error || '算式无效', code: prepared.code };
    const before = new Set(d.formulas.issues.map(formulaIssueSignature));
    const candidate = clone(current);
    const oldItem = pathGet(candidate, path);
    if (!oldItem || typeof oldItem !== 'object') return { ok: false, error: '找不到要编辑的来源项' };
    oldItem.formula = prepared.formula;
    const derived = computeCharacter(candidate);
    const entry = derived.formulas.entries.find(item => item.path === path) || null;
    const newIssues = derived.formulas.issues.filter(issue => !before.has(formulaIssueSignature(issue)));
    if (newIssues.length) return { ok: false, error: formulaIssueCopy(newIssues[0]), code: newIssues[0].code, derived };
    if (!entry || entry.status === 'invalid' || entry.status === 'stale') {
      return { ok: false, error: entry && entry.issues && entry.issues[0] ? formulaIssueCopy(entry.issues[0]) : '算式无效', code: 'invalid_formula', derived };
    }
    return { ok: true, entry, formula: prepared.formula, derived };
  }

  function refreshFormulaFeedback(derived) {
    const d = derived || computeCharacter(current);
    $$('[data-formula-status]').forEach(el => {
      const path = el.dataset.formulaStatus;
      const draft = ui.formulaDrafts[path];
      if (draft) {
        el.className = 'formula-feedback is-invalid';
        el.innerHTML = formulaFeedbackInner(null, draft.error);
        return;
      }
      const entry = d.formulas.entries.find(item => item.path === path);
      if (!entry) { el.innerHTML = ''; return; }
      el.className = 'formula-feedback is-' + entry.status;
      el.innerHTML = formulaFeedbackInner(entry);
    });
    $$('[data-formula-input]').forEach(input => {
      const path = input.dataset.formulaInput;
      const draft = ui.formulaDrafts[path];
      const entry = d.formulas.entries.find(item => item.path === path);
      const invalid = Boolean(draft) || Boolean(entry && (entry.status === 'invalid' || entry.status === 'stale'));
      input.classList.toggle('is-invalid', invalid);
      if (invalid) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
    });
  }

  function updateFormulaInputPreview(target) {
    const path = target.dataset.formulaInput;
    if (!path) return;
    ui.formulaTarget = target;
    const result = previewFormulaText(target.value, path);
    const feedback = findFormulaFeedback(path);
    target.classList.toggle('is-invalid', !result.ok);
    if (result.ok) target.removeAttribute('aria-invalid'); else target.setAttribute('aria-invalid', 'true');
    if (!feedback) return;
    if (result.ok) {
      feedback.className = 'formula-feedback is-' + result.entry.status + ' is-preview';
      const previewTag = uiCopy('A-13');
      feedback.innerHTML = formulaFeedbackInner(result.entry) + (previewTag ? `<span class="formula-preview-tag">${esc(previewTag)}</span>` : '');
    } else {
      feedback.className = 'formula-feedback is-invalid is-preview';
      feedback.innerHTML = formulaFeedbackInner(null, result.error);
    }
  }

  function commitFormulaText(path, text) {
    const result = previewFormulaText(text, path);
    if (!result.ok) {
      const message = result.error || '算式无效';
      ui.formulaDrafts[path] = { text: String(text), error: message };
      $$('[data-formula-input]').forEach(input => {
        if (input.dataset.formulaInput !== path) return;
        input.classList.add('is-invalid');
        input.setAttribute('aria-invalid', 'true');
      });
      const feedback = findFormulaFeedback(path);
      if (feedback) {
        feedback.className = 'formula-feedback is-invalid';
        feedback.innerHTML = formulaFeedbackInner(null, message);
      }
      toast('未保存：' + message, 'error', 5200);
      return false;
    }
    const item = pathGet(current, path);
    if (!item) return false;
    item.formula = result.formula;
    item.value = result.entry.value;
    delete ui.formulaDrafts[path];
    $$('[data-formula-input]').forEach(input => {
      if (input.dataset.formulaInput !== path) return;
      input.value = result.formula.text;
      input.classList.remove('is-invalid');
      input.removeAttribute('aria-invalid');
    });
    markChanged();
    return true;
  }

  function setVitalFeedback(message, error = false) {
    const feedback = $('#vitalFormulaFeedback');
    if (!feedback) return;
    feedback.className = 'formula-feedback vital-formula-feedback ' + (error ? 'is-invalid' : (message ? 'is-fixed' : ''));
    const idle = uiCopy('B-01');
    feedback.innerHTML = message
      ? formulaFeedbackInner(null, '') + `<span class="formula-detail">${esc(message)}</span>`
      : (idle ? `<span class="formula-detail">${esc(idle)}</span>` : '');
  }

  function clearVitalFeedback() {
    const input = $('#vitalCurrentInput');
    if (input) { input.classList.remove('is-invalid'); input.removeAttribute('aria-invalid'); }
    const feedback = $('#vitalFormulaFeedback');
    if (!feedback) return;
    feedback.className = 'formula-feedback vital-formula-feedback';
    const idle = uiCopy('B-01');
    feedback.innerHTML = idle ? `<span class="formula-detail">${esc(idle)}</span>` : '';
  }

  function previewVitalInput(target) {
    ui.formulaTarget = target;
    const kind = ui.statEditor ? vitalKindOfEditor(ui.statEditor.kind) : null;
    if (!kind || kind === 'intelligence') return;
    const d = computeCharacter(current);
    const v = d[kind];
    if (!v) return;
    const ceiling = v.total ?? v.max;
    const expression = target.value.trim();
    if (!expression) {
      target.classList.remove('is-invalid');
      target.removeAttribute('aria-invalid');
      clearVitalFeedback();
      return;
    }
    const result = FORMULA.evaluateCurrentInput(expression, {
      catalog: FORMULA.buildCatalog(current), values: d.referenceValues, current: v.current, max: ceiling,
    });
    if (!result.ok) {
      target.classList.add('is-invalid');
      target.setAttribute('aria-invalid', 'true');
      setVitalFeedback(result.code === 'live_not_allowed' ? uiCopy('B-20') : result.error, true);
      return;
    }
    target.classList.remove('is-invalid');
    target.removeAttribute('aria-invalid');
    let extra = '';
    if (result.clampedHigh) extra = uiCopy('B-14', 1, { 原值: fmt(result.calculated), 上限: fmt(ceiling) });
    else if (result.clampedLow) extra = uiCopy('B-14', 2, { 原值: fmt(result.calculated) });
    setVitalFeedback(uiCopy('B-14', 0, { 结果: fmt(result.value), 上限: fmt(ceiling), 当前: fmt(v.current) }) + extra);
  }

  /** Resolve and apply a one-time pool expression. Never stores a live pool formula. */
  function applyVitalExpression(kind, text) {
    const d = computeCharacter(current);
    const v = d[kind];
    if (!v || ((kind === 'intelligence' || kind === 'qi') && !v.enabled)) return false;
    const ceiling = v.total ?? v.max;
    const result = FORMULA.evaluateCurrentInput(text, {
      catalog: FORMULA.buildCatalog(current), values: d.referenceValues, current: v.current, max: ceiling,
    });
    const input = $('#vitalCurrentInput');
    if (!result.ok) {
      if (input) { input.classList.add('is-invalid'); input.setAttribute('aria-invalid', 'true'); }
      setVitalFeedback('未结算：' + (result.code === 'live_not_allowed' ? uiCopy('B-20') : result.error), true);
      return false;
    }
    if (result.reachedMax) applyVitalCurrent(kind, null, { full: true });
    else applyVitalCurrent(kind, result.value);
    if (input) { input.classList.remove('is-invalid'); input.removeAttribute('aria-invalid'); }
    let extra = '';
    if (result.clampedHigh) extra = uiCopy('B-15', 1, { 原值: fmt(result.calculated) });
    else if (result.clampedLow) extra = uiCopy('B-15', 2, { 原值: fmt(result.calculated) });
    setVitalFeedback(uiCopy('B-15', 0, { 结果: fmt(result.value), 上限: fmt(ceiling) }) + extra);
    return true;
  }

  function renderLedgerDialog() {
    const resource = getEditorResource();
    const dialog = $('#ledgerDialog');
    if (!resource) { dialog.innerHTML = ''; return; }
    const def = RESOURCE_DEFS.find(r => r.id === resource.id) || { icon: 'bookmark' };
    const entries = resource.entries;
    const total = sum(entries.map(entry => entry.amount));
    const rows = entries.map((entry, index) => `<div class="ledger-entry-row">
      <input class="input" type="text" data-bind="resources.${RESOURCE_DEFS.findIndex(r => r.id === resource.id)}.entries.${index}.label" value="${esc(entry.label)}" placeholder="${esc(copyLine('B-18', 0))}" aria-label="${esc(resource.name)}流水${index + 1}说明">
      <input class="input input-number input-amount" type="number" step="any" inputmode="decimal" data-bind="resources.${RESOURCE_DEFS.findIndex(r => r.id === resource.id)}.entries.${index}.amount" data-num="true" value="${inputNum(entry.amount)}" placeholder="${esc(copyLine('B-18', 1))}" aria-label="${esc(resource.name)}流水${index + 1}金额">
      <button type="button" class="icon-btn" data-action="remove-ledger-entry" data-index="${index}" title="移除这一条流水" aria-label="移除流水${index + 1}">${icon('trash')}</button>
    </div>`).join('');
    const ledgerIntro = uiCopy('B-16');
    const ledgerHint = uiCopy('B-17', 0);
    const ledgerBalanceNote = uiCopy('B-17', 1);
    const ledgerEmpty = uiCopy('B-19');
    dialog.innerHTML = `<div class="modal-card">
      <div class="modal-head"><div><p class="eyebrow">RESOURCE LEDGER</p><h2>${icon(def.icon)} ${esc(resource.name)}账本</h2>${ledgerIntro ? `<p>${esc(ledgerIntro)}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="modal-total-bar"><span>${esc(uiLabel('UI-INV-LEDGER-BALANCE', '当前余额'))}</span><strong data-live="editor.total">${fmt(total)}</strong>${ledgerBalanceNote ? `<small>${esc(ledgerBalanceNote)}</small>` : ''}</div>
        ${ledgerHint ? `<div class="ledger-hint">${icon('info')}<span>${esc(ledgerHint)}</span></div>` : ''}
        <div class="modal-section-label">${esc(uiLabel('UI-INV-LEDGER-DETAIL', '流水明细'))} <span>${entries.length} 条</span></div>
        <div class="stat-edit-list">${rows || (ledgerEmpty ? `<div class="empty-inline modal-empty">${icon('info')}<span>${esc(ledgerEmpty)}</span></div>` : '')}</div>
        <div class="modal-add-wrap"><button type="button" class="btn btn-soft btn-sm" data-action="add-ledger-entry">${icon('plus')}${esc(uiLabel('UI-INV-LEDGER-ADD', '添加一笔流水'))}</button></div>
      </div>
      <div class="modal-foot"><span class="skill-foot-note">${icon('check')}修改即时生效并自动保存</span><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div>
    </div>`;
  }

  function openStatDialog(kind, key) {
    const attrDialog = $('#attrDialog');
    if (attrDialog && attrDialog.open) attrDialog.close();
    ui.attrEditor = null;
    ui.ledgerEditor = null;
    ui.statEditor = { kind, key: kind === 'custom' ? Number(key) : key };
    renderStatDialog();
    const dialog = $('#statDialog');
    if (!dialog.open) dialog.showModal();
  }

  function openLedgerDialog(resourceId) {
    ui.statEditor = null;
    ui.ledgerEditor = resourceId;
    const ledger = $('#ledgerDialog');
    renderLedgerDialog();
    if (!ledger.open) ledger.showModal();
  }

  // ------------------------------------------------------------------------
  // Dialogs: character manager & confirmation
  // ------------------------------------------------------------------------

  function renderCharDialog() {
    const dialog = $('#charDialog');
    const rows = store.characters.map(c => {
      const isCurrent = c.id === current.id;
      const name = c.profile.name.trim() || '未命名角色';
      const meta = [c.profile.cls || '尚未选择职业', parseLevel(c.profile.level) ? 'Lv.' + parseLevel(c.profile.level) : '', '更新于 ' + formatWhen(c.updatedAt)].filter(Boolean).join(' · ');
      const hasAvatar = Boolean(c.profile && c.profile.avatarImageId);
      return `<div class="char-row ${isCurrent ? 'current' : ''}" data-char-id="${esc(c.id)}">
        <div class="char-avatar ${hasAvatar ? 'has-avatar-img' : ''}">${renderAvatarContent(c, name)}</div>
        <div class="char-row-main"><strong>${esc(name)}</strong><small>${esc(meta)}</small></div>
        <div class="char-row-actions">
          ${isCurrent ? `<span class="char-current-label">${esc(uiLabel('UI-CHAR-CURRENT', '当前'))}</span>` : `<button type="button" class="btn btn-soft btn-sm" data-action="switch-char" data-id="${esc(c.id)}">${esc(uiLabel('UI-CHAR-SWITCH', '切换'))}</button>`}
          <button type="button" class="icon-btn" data-action="duplicate-char" data-id="${esc(c.id)}" title="${esc(uiLabel('UI-CHAR-COPY-TITLE', '复制这个角色'))}" aria-label="复制${esc(name)}">${icon('copy')}</button>
          <button type="button" class="icon-btn danger" data-action="delete-char" data-id="${esc(c.id)}" title="${esc(uiLabel('UI-CHAR-DELETE-TITLE', '删除这个角色'))}" aria-label="删除${esc(name)}">${icon('trash')}</button>
        </div>
      </div>`;
    }).join('');
    dialog.innerHTML = `<div class="modal-card">
      <div class="modal-head"><div><p class="eyebrow">CHARACTERS</p><h2>${esc(uiLabel('UI-CHAR-DIALOG-TITLE', '角色管理'))}</h2>${uiCopy('XC-14') ? `<p>${esc(uiCopy('XC-14'))}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body"><div class="char-list">${rows}</div>
        ${uiCopy('XC-15') ? `<div class="storage-note">${icon('info')}<span>${esc(uiCopy('XC-15'))}</span></div>` : ''}
      </div>
      <div class="modal-foot char-dialog-foot"><div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary btn-sm" data-action="new-char">${icon('plus')}${esc(uiLabel('UI-CHAR-NEW', '新建空白角色'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="import-char">${icon('upload')}${esc(uiLabel('UI-CHAR-IMPORT', '导入备份'))}</button><button type="button" class="btn btn-soft btn-sm xlsx-import-btn" data-action="import-char-xlsx">${icon('upload')}${esc(uiLabel('UI-CHAR-IMPORT-XLSX', '导入旧版 Excel 卡 (.xlsx)'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="cloud-open-share">${icon('share')}${esc(uiLabel('UI-CLOUD-SHARE-BUTTON', '分享到云端'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="cloud-open-import">${icon('download')}${esc(uiLabel('UI-CLOUD-IMPORT-BUTTON', '分享码导入'))}</button></div><div class="char-dialog-export"><button type="button" class="btn btn-ghost btn-sm" data-action="export-char" title="${esc(uiLabel('UI-CHAR-EXPORT-LIGHT-TIP', '导出当前角色（轻量备份，不含立绘）'))}">${icon('download')}${esc(uiLabel('UI-CHAR-EXPORT', '导出当前角色'))}</button>${currentAppearanceImages().length ? `<button type="button" class="btn btn-soft btn-sm" data-action="export-char-with-images">${icon('download')}${esc(uiLabel('UI-CHAR-EXPORT-FULL', '导出完整备份（含立绘）'))}</button>` : ''}</div></div>
    </div>`;
  }

  function openCharDialog() {
    renderCharDialog();
    const dialog = $('#charDialog');
    if (!dialog.open) dialog.showModal();
  }

  function openSkillPicker() {
    const dialog = $('#skillDialog');
    if (!dialog) return;
    ui.skillParse = null;
    const summaries = {};
    uiCopy('SC-01', 0).split('\n').forEach(line => {
      const at = Math.max(line.indexOf('：'), line.indexOf(':'));
      if (at > 0) summaries[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    });
    const cards = SKILL_PROFESSIONS.map(def => `<div class="skill-profession-option">
      <button type="button" class="spo-main" data-action="create-skill-of" data-profession="${esc(def.code)}">
        <span class="spo-head"><span class="spo-profession">${esc(def.name)}</span><span class="spo-type">${esc(def.skillType)}</span></span>
        <span class="spo-summary">${esc(summaries[def.name] || def.summary || '')}</span>
        <span class="spo-columns">${def.fields.map(field => `<span>${esc(field.label)}</span>`).join('')}</span>
      </button>
      <button type="button" class="btn-link spo-parse" data-action="open-skill-parse" data-mode="create" data-profession="${esc(def.code)}">${icon('edit')}${esc(uiLabel('UI-SK-PICKER-PARSE', '粘贴原文解析'))}</button>
    </div>`).join('');
    dialog.innerHTML = `<div class="modal-card skill-picker-card">
      <div class="modal-head"><div><p class="eyebrow">NEW SKILL · 选择职业与技能类型</p><h2>${esc(uiLabel('UI-SK-PICKER-TITLE', '要添加哪一种技能？'))}</h2><p>六个职业各有自己的技能栏目。选定后会按该职业的原表格式展示对应的可编辑字段。</p></div><button type="button" class="icon-btn" data-action="close-skill-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body"><div class="skill-picker-parse"><button type="button" class="btn btn-primary btn-sm" data-action="open-skill-parse" data-mode="create">${icon('edit')}${esc(uiLabel('UI-SK-PICKER-PARSE-AUTO', '粘贴技能原文解析（自动识别职业）'))}</button></div><div class="skill-profession-grid">${cards}</div><div class="skill-picker-tip">${icon('info')}创建后可先填栏目内容再命名；每个栏目都能单独编辑。官方技能仍可在「官方技能库」整项一键加入。</div></div>
      <div class="modal-foot"><button type="button" class="btn btn-ghost" data-action="close-skill-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button></div>
    </div>`;
    if (!dialog.open) dialog.showModal();
  }

  function createSkillOfProfession(code, initial = null) {
    const def = getSkillProfession(code);
    if (!def) return;
    const fields = {};
    def.fields.forEach(field => {
      const preset = initial && initial.fields && Object.prototype.hasOwnProperty.call(initial.fields, field.key) ? initial.fields[field.key] : '';
      fields[field.key] = String(preset ?? '');
    });
    const skill = { id: uid('skill'), name: initial && initial.name ? String(initial.name) : '', professionCode: def.code, fields, notes: '', favorite: false, equipped: true };
    if (def.code === 'yineng') skill.skillCategory = 'general';
    skill.equipped = autoEquipForNewSkill(current, skill);
    current.skills.push(skill);
    ui.skillQuery = '';
    ui.skillFilter = 'all';
    ui.skillsTab = 'list';
    ui.selectedSkillId = skill.id;
    ui.skillEditMode = !initial || !String(initial.name || '').trim();
    ui.skillFormulaEditorOpen = false;
    ui.skillShowMutedLinkages = false;
    ui.lastDiceRoll = null;
    if (ui.mobilePane) ui.mobilePane.skills = 'detail';
    markChanged();
    const dialog = $('#skillDialog');
    if (dialog && dialog.open) dialog.close();
    if (activeRoute === 'skills') renderRoute({ keepScroll: true, focusSelector: '.skill-title-input' });
    else go('skills', { focusSelector: '.skill-title-input' });
    const state = skillEquipState(current, skill);
    const fullNote = state.toggle && !state.active;
    toast(`已添加一项${def.name}${def.skillType}，填写后会自动保存${fullNote ? '。' + uiCopyLine('SK-02', 7) : ''}`, 'success', fullNote ? 4600 : 2800);
    const bonusText = describeSkillBonuses(skill);
    if (bonusText) {
      toast(state.active
        ? `已自动应用属性加成：${bonusText}（可在技能详情单独关闭）。`
        : `识别到属性加成：${bonusText}；这项技能当前未生效，装配后才会应用。`, 'success', 5200);
    }
  }

  let confirmResolver = null;
  function confirmAction({ title, text, confirmLabel = uiLabel('UI-CONFIRM-DEFAULT', '确认删除'), danger = true }) {
    return new Promise(resolve => {
      const dialog = $('#confirmDialog');
      if (!dialog) { resolve(window.confirm(title + (text ? '\n' + text : ''))); return; }
      confirmResolver = resolve;
      dialog.returnValue = 'cancel';
      dialog.innerHTML = `<div class="confirm-body"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}</div><div class="confirm-actions"><button type="button" class="btn btn-ghost" data-action="resolve-confirm" data-value="cancel">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button><button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-action="resolve-confirm" data-value="confirm">${esc(confirmLabel)}</button></div>`;
      dialog.addEventListener('close', function onClose() {
        dialog.removeEventListener('close', onClose);
        const resolver = confirmResolver;
        confirmResolver = null;
        if (resolver) resolver(dialog.returnValue === 'confirm');
      });
      dialog.showModal();
    });
  }

  // ------------------------------------------------------------------------
  // UI state, toasts, navigation
  // ------------------------------------------------------------------------

  const ui = {
    networkOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    selectedAttr: 'strength',
    attrEditor: null,
    pendingAttrEditor: null,
    skillQuery: '',
    skillFilter: 'all',
    skillsTab: 'list',
    selectedSkillId: null,
    skillEditMode: false,
    skillFormulaEditorOpen: false,
    skillShowMutedLinkages: false,
    lastDiceRoll: null,
    statEditor: null,
    ledgerEditor: null,
    libraryQuery: '',
    libraryProfession: 'all',
    librarySelectedId: null,
    itemQuery: '',
    itemSheet: 'all',
    itemPriceFilter: 'all',
    itemSelectedId: null,
    selectedMarkerId: null,
    openInventoryItems: {},
    markerDialog: null,
    itemEditor: null,
    starterClassTab: '武者',
    inventoryTab: 'backpack',
    starterGearExpanded: false,
    revealedCustomResources: [],
    skillParse: null,
    classCoreOpen: false,
    formulaDrafts: {},
    formulaTarget: null,
    formulaDraftCharId: '',
    boostSelectedAttrs: [],
    mobilePane: { skills: 'list', library: 'list', items: 'list' },
    attrMobileTab: 'special',
    originKnowledgeMode: '',
    classKnowledgePick: '',
    traitsMobileTab: 'auto',
    relationsMobileTab: 'allies',
    profileMobileTab: 'appearance',
    revealedCustomAttrs: [],
    imageDialog: null,
    update: {
      checking: false,
      checked: false,
      installing: false,
      busy: false,
      error: '',
      notice: '',
      platform: null,
      manifest: null,
      hotfix: null,
      installer: null,
      ready: false,
      hotfixInstalled: null,
      banner: '',
    },
    cloud: {
      dialog: null,
      accountTab: 'login',
      busy: false,
      error: '',
      emailDraft: '',
      nicknameDraft: '',
      afterLogin: '',
      pendingPublish: null,
      syncBusy: false,
      syncNote: '',
      syncError: '',
      workshop: {
        loaded: false,
        loading: false,
        error: '',
        kind: 'all',
        profession: 'all',
        q: '',
        mine: false,
        items: [],
        total: 0,
        ownIds: {},
        expandedId: null,
      },
      share: {
        busy: false,
        includeGallery: true,
        replaceExisting: true,
        error: '',
        result: null,
        myShares: [],
        mySharesLoading: false,
        mySharesError: '',
        targetCharId: '',
      },
      import: { code: '', busy: false, error: '' },
      publish: null,
    },
    roster: {
      tab: 'shares',
      loaded: false,
      loading: false,
      error: '',
      q: '',
      profession: 'all',
      mine: false,
      items: [],
      total: 0,
      sharesQueued: false,
      parties: { loaded: false, loading: false, error: '', q: '', mine: false, items: [], total: 0, reloadQueued: false },
      selectedCode: '',
      detail: null,
      detailLoading: false,
      detailError: '',
      openCode: '',
      partyForm: null,
      memberForm: null,
      joinForm: null,
      viewer: null,
    },
  };

  function isOfflineNow() {
    return ui.networkOnline === false || (typeof navigator !== 'undefined' && navigator.onLine === false);
  }

  function isNetworkLikeError(message) {
    return /无法连接|网络|超时|离线|Failed to fetch|NetworkError|ECONN|502|503|504/i.test(String(message || ''));
  }

  function renderCloudOfflineBanner(retryAction, retryLabel = '重新连接') {
    if (!isOfflineNow()) return '';
    const button = retryAction
      ? `<button type="button" class="btn btn-ghost btn-sm" data-action="${esc(retryAction)}">${icon('arrow')}${esc(retryLabel)}</button>`
      : '';
    return `<div class="cloud-offline-banner" role="status">${icon('cloud')}<span class="cloud-offline-banner-copy">当前处于离线状态，本地角色卡与已缓存官方库仍可离线正常使用；恢复联网后点击刷新即可同步云端。</span>${button}</div>`;
  }

  function renderCloudSkeleton(variant = 'cards', count = 6) {
    const aria = 'aria-busy="true" aria-label="正在加载云端内容"';
    const card = `<div class="cloud-skeleton-card" aria-hidden="true">
      <div class="cloud-skeleton-head"><span class="cloud-skeleton-avatar"></span><span class="cloud-skeleton-line w-md"></span></div>
      <div class="cloud-skeleton-body"><span class="cloud-skeleton-line w-lg"></span><span class="cloud-skeleton-line w-md"></span></div>
      <div class="cloud-skeleton-tags"><span class="cloud-skeleton-line"></span><span class="cloud-skeleton-line"></span></div>
    </div>`;
    if (variant === 'detail') {
      const rows = '<span class="cloud-skeleton-row"></span>'.repeat(4);
      return `<div class="cloud-skeleton-grid is-detail" ${aria}>
        <div class="cloud-skeleton-card" aria-hidden="true"><div class="cloud-skeleton-head"><span class="cloud-skeleton-avatar"></span><div class="cloud-skeleton-body"><span class="cloud-skeleton-line w-md"></span><span class="cloud-skeleton-line w-sm"></span></div></div><span class="cloud-skeleton-line w-lg"></span></div>
        <div class="cloud-skeleton-card" aria-hidden="true"><span class="cloud-skeleton-line w-md"></span><div class="cloud-skeleton-block"></div></div>
        <div class="cloud-skeleton-card" aria-hidden="true"><div class="cloud-skeleton-list">${rows}</div></div>
      </div>`;
    }
    if (variant === 'catalog') {
      const leftRows = '<span class="cloud-skeleton-row"></span>'.repeat(5);
      const rightRows = '<span class="cloud-skeleton-row"></span>'.repeat(3);
      return `<div class="cloud-skeleton-grid is-catalog" ${aria}>
        <div class="cloud-skeleton-card" aria-hidden="true"><div class="cloud-skeleton-head"><span class="cloud-skeleton-avatar"></span><span class="cloud-skeleton-line w-md"></span></div><span class="cloud-skeleton-line w-lg"></span><div class="cloud-skeleton-list">${leftRows}</div></div>
        <div class="cloud-skeleton-card" aria-hidden="true"><div class="cloud-skeleton-head"><span class="cloud-skeleton-avatar"></span><div class="cloud-skeleton-body"><span class="cloud-skeleton-line w-md"></span><span class="cloud-skeleton-line w-sm"></span></div></div><span class="cloud-skeleton-line w-lg"></span><span class="cloud-skeleton-line w-md"></span><div class="cloud-skeleton-block"></div><div class="cloud-skeleton-list">${rightRows}</div></div>
      </div>`;
    }
    const total = Math.max(1, Number(count) || 1);
    return `<div class="cloud-skeleton-grid" ${aria}>${Array.from({ length: total }, () => card).join('')}</div>`;
  }

  function renderCloudStatePanel({ variant = 'error', iconName = 'info', title, message, retryAction = '', retryLabel = '重试', extraHtml = '', offlineHint = false }) {
    const friendlyOffline = variant === 'error' && (isOfflineNow() || isNetworkLikeError(message) || offlineHint);
    const stateClass = friendlyOffline || variant === 'offline' ? 'is-offline' : (variant === 'empty' ? 'is-empty' : 'is-error');
    const hintHtml = friendlyOffline
      ? `<div class="cloud-state-hint">${icon('info')}<span>离线或弱网下，你的本地角色卡与离线官方库仍可照常使用；网络恢复后点击下方按钮即可重试。</span></div>`
      : '';
    const retryHtml = retryAction
      ? `<button type="button" class="btn btn-primary" data-action="${esc(retryAction)}">${icon('arrow')}${esc(retryLabel)}</button>`
      : '';
    const actionsHtml = retryHtml || extraHtml
      ? `<div class="cloud-state-actions">${retryHtml}${extraHtml || ''}</div>`
      : '';
    return `<section class="cloud-state-panel ${stateClass}" role="${variant === 'error' ? 'alert' : 'status'}"><span class="cloud-state-icon">${icon(iconName || 'info')}</span><h2>${esc(title || '')}</h2>${message ? `<p>${esc(message)}</p>` : ''}${hintHtml}${actionsHtml}</section>`;
  }

  function toast(message, type = 'success', duration = 2800) {
    const region = $('#toastRegion');
    if (!region) return;
    if (typeof region.showPopover === 'function') {
      if (!region.hasAttribute('popover')) region.setAttribute('popover', 'manual');
      try {
        if (region.matches(':popover-open')) region.hidePopover();
        region.showPopover();
      } catch (error) { /* ignore if popover promotion is unavailable */ }
    }
    const node = document.createElement('div');
    node.className = 'toast' + (type === 'error' ? ' error' : '');
    node.setAttribute('role', type === 'error' ? 'alert' : 'status');
    node.innerHTML = `${icon(type === 'error' ? 'info' : 'check')}<span>${esc(message)}</span>`;
    region.appendChild(node);
    setTimeout(() => {
      node.classList.add('out');
      setTimeout(() => {
        node.remove();
        if (!region.childElementCount && typeof region.hidePopover === 'function') {
          try { if (region.matches(':popover-open')) region.hidePopover(); } catch (error) { /* ignore */ }
        }
      }, 260);
    }, duration);
  }

  function detailsPersistKey(details) {
    if (details.id) return 'id:' + details.id;
    if (details.hasAttribute('data-persist-open')) return 'data-persist-open:' + details.getAttribute('data-persist-open');
    const summary = details.querySelector(':scope > summary');
    const summaryText = summary ? summary.textContent : '';
    return (typeof details.className === 'string' ? details.className : '') + '::' + summaryText.trim().slice(0, 80);
  }

  const PERSIST_SCROLL_SELECTORS = ['.skill-list-panel', '.library-list-panel', '.item-library-list', '[data-persist-scroll]'];

  function renderRoute(options = {}) {
    hideFloatingHelp();
    if (ui.formulaDraftCharId !== current.id) {
      ui.formulaDrafts = {};
      ui.formulaTarget = null;
      ui.formulaDraftCharId = current.id;
    }
    const hash = (location.hash || '').replace(/^#/, '');
    const route = Object.prototype.hasOwnProperty.call(ROUTES, hash) ? hash : 'overview';
    const routeChanged = activeRoute !== route;
    activeRoute = route;
    if (routeChanged) ui.classCoreOpen = false;
    const main = $('#main');
    const renderers = { overview: renderOverview, profile: renderProfile, attributes: renderAttributes, skills: renderSkills, library: renderOfficialLibrary, items: renderOfficialItems, workshop: renderWorkshop, roster: renderRoster, traits: renderTraits, inventory: renderInventory, relations: renderRelations };
    let persistOpenKeys = null;
    let persistScroll = null;
    if (!routeChanged && options.keepScroll) {
      persistOpenKeys = new Set();
      main.querySelectorAll('details[open]').forEach(details => {
        if (details.classList.contains('ui-help') || details.closest('.ui-help')) return;
        persistOpenKeys.add(detailsPersistKey(details));
      });
      persistScroll = [];
      PERSIST_SCROLL_SELECTORS.forEach(selector => {
        main.querySelectorAll(selector).forEach((container, index) => {
          persistScroll.push({ selector, index, scrollTop: container.scrollTop });
        });
      });
    }
    main.innerHTML = renderers[route]();
    if (persistOpenKeys) {
      main.querySelectorAll('details').forEach(details => {
        if (details.classList.contains('ui-help') || details.closest('.ui-help')) return;
        if (persistOpenKeys.has(detailsPersistKey(details))) details.open = true;
      });
    }
    if (persistScroll) {
      PERSIST_SCROLL_SELECTORS.forEach(selector => {
        main.querySelectorAll(selector).forEach((container, index) => {
          const saved = persistScroll.find(item => item.selector === selector && item.index === index);
          if (saved) container.scrollTop = saved.scrollTop;
        });
      });
    }
    if (!options.keepScroll) window.scrollTo(0, 0);
    refreshLive();
    requestAnimationFrame(() => {
      autoGrowAll(main);
      if (options.focusBind) focusSoon(options.focusBind, true);
      else if (options.focusSelector) focusSoon(options.focusSelector);
      else if (options.focusId) focusSoon('#' + options.focusId);
    });
    closeNav();
    if (route === 'attributes' && ui.pendingAttrEditor) {
      const key = ui.pendingAttrEditor;
      ui.pendingAttrEditor = null;
      openAttrDialog(key);
    }
    if (route === 'library' && !officialLibrary.loaded && !officialLibrary.loading && !officialLibrary.error) loadOfficialLibrary();
    if (route === 'items' && !officialItemLibrary.loaded && !officialItemLibrary.loading && !officialItemLibrary.error) loadOfficialItemLibrary();
    if (route === 'workshop' && !ui.cloud.workshop.loaded && !ui.cloud.workshop.loading && !ui.cloud.workshop.error) loadWorkshop();
    if (route === 'roster') {
      if (ui.roster.tab === 'shares' && !ui.roster.loaded && !ui.roster.loading && !ui.roster.error) loadShares();
      else if (ui.roster.tab === 'parties' && !ui.roster.selectedCode && !ui.roster.detailLoading && !ui.roster.parties.loaded && !ui.roster.parties.loading && !ui.roster.parties.error) loadParties();
    }
  }

  function go(route, options = {}) {
    if (!Object.prototype.hasOwnProperty.call(ROUTES, route)) route = 'overview';
    const targetHash = '#' + route;
    if (location.hash === targetHash) {
      if (options.beforeRender) options.beforeRender();
      renderRoute(options);
      if (options.scrollTo) {
        requestAnimationFrame(() => document.getElementById(options.scrollTo)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      }
    } else {
      ui.pendingRouteOptions = options;
      if (options.beforeRender) options.beforeRender();
      location.hash = route;
    }
  }

  function openNav() {
    $('#sidebar')?.classList.add('open');
    $('#navBackdrop')?.classList.add('open');
    $('#mobileMenuBtn')?.setAttribute('aria-expanded', 'true');
  }

  function closeNav() {
    $('#sidebar')?.classList.remove('open');
    $('#navBackdrop')?.classList.remove('open');
    $('#mobileMenuBtn')?.setAttribute('aria-expanded', 'false');
  }

  // ------------------------------------------------------------------------
  // Input & change handling
  // ------------------------------------------------------------------------

  function commitField(target) {
    const bind = target.dataset.bind;
    if (!bind) return;
    let value;
    if (target.type === 'checkbox') value = target.checked;
    else if (target.dataset.num === 'true') {
      if (target.dataset.nullable === 'true' && target.value.trim() === '') value = null;
      else {
        value = Number(target.value);
        if (!Number.isFinite(value)) value = 0;
        if (target.dataset.int === 'true') value = Math.trunc(value);
      }
    } else value = target.value;
    pathSet(current, bind, value);
  }

  function afterFieldChanged(target, bind) {
    if (bind === 'profile.cls') { ui.boostSelectedAttrs = []; ui.classKnowledgePick = ''; }
    if (bind === 'profile.origin') { ui.originKnowledgeMode = ''; reconcileKnowledgeGrowth(current); }
    if (bind === 'profile.level' || bind === 'profile.cls') {
      reconcileTalentGrowth(current);
      reconcileKnowledgeGrowth(current);
    }
    markChanged();
    const vitalKind = ui.statEditor ? vitalKindOfEditor(ui.statEditor.kind) : null;
    const extraListKey = { hp: 'extraHp', sp: 'extraSp', qi: 'extraQi' }[vitalKind];
    if (vitalKind && extraListKey && bind.startsWith(extraListKey + '.')) syncVitalDialog(vitalKind);
    if (bind.startsWith('skills.')) {
      const visible = getVisibleSkills();
      const list = $('#skillList');
      if (list) {
        refreshSkillListOnly(true);
      }
      const panel = $('#skillRulesPanel');
      if (panel) panel.outerHTML = renderSkillRulesPanel();
      const costState = computeCharacter(current);
      const overCosts = [];
      if (costState.sp.costExceeded) overCosts.push(uiCopy('LD-03', 0, { 需支付: fmt(costState.sp.cost), 支付前上限: fmt(costState.sp.beforeCost) }));
      if (costState.hp.costExceeded) overCosts.push(uiCopy('LD-03', 1, { 需支付: fmt(costState.hp.cost), 支付前上限: fmt(costState.hp.beforeCost) }));
      const costKey = overCosts.length ? [costState.sp.costExceeded ? 'sp' : '', costState.hp.costExceeded ? 'hp' : ''].filter(Boolean).join('+') : '';
      if (costKey && ui.costWarningState !== costKey) {
        ui.costWarningState = costKey;
        toast(overCosts.join(' '), 'error', 5800);
      } else if (!costKey) ui.costWarningState = '';
    }
    if (/^skillSettings\.magic(?:Core|Markers\.\d+)\.enhancements\.\d+\.kind$/.test(bind)) {
      renderRoute({ keepScroll: true });
    }
    if (/^skills\.\d+\.(?:name|fields\.)/.test(bind) && activeRoute === 'skills') scheduleSkillEffectsRefresh();
    if (typeof target.selectionStart === 'number' && target.tagName === 'TEXTAREA') autoGrow(target);
  }

  function onInput(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.id === 'skillSearch') {
      ui.skillQuery = target.value;
      updateSearchClearVisibility();
      updateSkillResults(true);
      return;
    }
    if (target.id === 'librarySearch') {
      ui.libraryQuery = target.value;
      const clear = $('#librarySearchClear');
      if (clear) clear.hidden = !target.value;
      updateLibraryResults(true);
      return;
    }
    if (target.id === 'itemSearch') {
      ui.itemQuery = target.value;
      const clear = $('#itemSearchClear');
      if (clear) clear.hidden = !target.value;
      updateItemResults(true);
      return;
    }
    if (target.id === 'workshopSearch') { handleWorkshopSearchInput(target.value); return; }
    if (target.id === 'cloudShareCodeInput') { ui.cloud.import.code = target.value; return; }
    if (target.id === 'rosterSearch') { handleRosterSearchInput(target.value); return; }
    if (target.id === 'partySearch') { handlePartySearchInput(target.value); return; }
    if (target.id === 'partyCodeOpenInput') { ui.roster.openCode = target.value; return; }
    if (target.id === 'partyFormName' && ui.roster.partyForm) { ui.roster.partyForm.name = target.value; return; }
    if (target.id === 'partyFormDesc' && ui.roster.partyForm) { ui.roster.partyForm.description = target.value; return; }
    if (target.id === 'partyFormGm' && ui.roster.partyForm) { ui.roster.partyForm.gmName = target.value; return; }
    if (target.id === 'partyMemberCodeInput' && ui.roster.memberForm) { ui.roster.memberForm.manualCode = target.value; return; }
    if (target.id === 'partyMemberRoleInput' && ui.roster.memberForm) { ui.roster.memberForm.roleNote = target.value; return; }
    if (target.id === 'partyJoinCodeInput' && ui.roster.joinForm) { ui.roster.joinForm.partyCode = target.value; return; }
    if (target.id === 'partyJoinRoleInput' && ui.roster.joinForm) { ui.roster.joinForm.roleNote = target.value; return; }
    if (target.id === 'glanceSkillSearch') return;
    if (target.id === 'vitalCurrentInput') {
      if (target.classList.contains('vital-current-formula')) previewVitalInput(target);
      return;
    }
    if (target.id === 'magicBonusInput') return;
    if (target.matches('[data-formula-input]')) {
      updateFormulaInputPreview(target);
      return;
    }
    if (target.id === 'markerRawPaste') {
      if (ui.markerDialog && ui.markerDialog.kind === 'paste') ui.markerDialog.text = target.value;
      return;
    }
    if (target.id === 'markerRawMarkerPaste') {
      if (ui.markerDialog && ui.markerDialog.kind === 'markerPaste') ui.markerDialog.text = target.value;
      return;
    }
    if (target.id === 'markerOfficialSearch') {
      if (ui.markerDialog && ui.markerDialog.kind === 'link') {
        ui.markerDialog.query = target.value;
        const list = $('#markerLinkList');
        if (list) list.innerHTML = renderMarkerOfficialLinkList();
      }
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'markerText') && ui.markerDialog && ui.markerDialog.kind === 'markerPaste' && ui.markerDialog.draft) {
      ui.markerDialog.draft[target.dataset.markerText] = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'markerEffectText') && ui.markerDialog && ui.markerDialog.kind === 'markerPaste' && ui.markerDialog.draft) {
      const effect = ui.markerDialog.draft.effects[Number(target.dataset.markerEffectText)];
      if (effect) effect.text = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'markerEffectTarget') && ui.markerDialog && ui.markerDialog.kind === 'markerPaste' && ui.markerDialog.draft) {
      const effect = ui.markerDialog.draft.effects[Number(target.dataset.markerEffectTarget)];
      if (effect) effect.target = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'markerDraftName')) {
      if (ui.markerDialog && ui.markerDialog.draft) ui.markerDialog.draft.name = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'markerDraftCol')) {
      if (ui.markerDialog && ui.markerDialog.draft) ui.markerDialog.draft.fields[target.dataset.markerDraftCol] = target.value;
      return;
    }
    if (target.id === 'skillParseText') {
      if (ui.skillParse) ui.skillParse.text = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'skillDraftName')) {
      if (ui.skillParse && ui.skillParse.draft) ui.skillParse.draft.name = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'skillDraftCol')) {
      if (ui.skillParse && ui.skillParse.draft) {
        ui.skillParse.draft.fields[target.dataset.skillDraftCol] = target.value;
        scheduleDraftEffectsRefresh();
      }
      return;
    }
    if (target.matches('[data-skill-effect-formula], [data-skill-effect-snippet], [data-skill-effect-label]')) return;

    if (Object.prototype.hasOwnProperty.call(target.dataset, 'parseName')) {
      if (ui.itemEditor && ui.itemEditor.mode === 'parse' && ui.itemEditor.parsed) ui.itemEditor.parsed.item.name = target.value;
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'parseColumn')) {
      const state = ui.itemEditor;
      if (!state || state.mode !== 'parse' || !state.parsed) return;
      writeItemColumnFields(state.parsed.item, target.dataset.parseColumn, target.value, target.dataset.colField || 'value');
      if (target.tagName === 'TEXTAREA') autoGrow(target);
      return;
    }
    if (target.id === 'itemParseText') {
      if (ui.itemEditor && ui.itemEditor.mode === 'parse') ui.itemEditor.text = target.value;
      if (target.tagName === 'TEXTAREA') autoGrow(target);
      return;
    }
    if (target.id === 'itemNewColumnName') return;
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'itemColumn')) {
      const state = ui.itemEditor;
      if (!state || state.mode !== 'item') return;
      if ((target.dataset.colField || 'value') === 'key') return;
      const ref = getInventoryItemRef(state.kind, state.id);
      if (!ref) return;
      writeItemColumnFields(ref.item, target.dataset.itemColumn, target.value, target.dataset.colField || 'value');
      markChanged();
      if (target.tagName === 'TEXTAREA') autoGrow(target);
      return;
    }

    if (target.matches('[data-bind]')) {
      commitField(target);
      afterFieldChanged(target, target.dataset.bind);
      // Keep avatar fallback initials in sync while the name is being edited without touching loaded images.
      if (target.dataset.bind === 'profile.name') {
        const ch = firstChar(target.value);
        $$('#profileAvatar .avatar-fallback, #topAvatar .avatar-fallback, #topCharAvatar .avatar-fallback, #sidebarCharAvatar .avatar-fallback, #heroEmblem .avatar-fallback, .char-avatar .avatar-fallback')
          .forEach(node => { node.textContent = ch; });
      }
    }
  }

  function onChange(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (target.matches('[data-action="change-skill-binding"]')) {
      const skill = current.skills.find(item => item.id === target.dataset.id);
      if (!skill) return;
      const value = String(target.value || '');
      const name = String(skill.name || '').trim() || '未命名技能';
      if (!value) {
        delete skill.grantedBy;
        const def = getSkillProfession(skill.professionCode);
        if (def) {
          const category = def.code === 'yineng' ? skillCategoryOf(skill) : 'general';
          const capacity = equipCapacityFor(current, def.code, category);
          const active = countEquippedSkills(current, def.code, category);
          if (capacity !== null && active >= capacity) skill.equipped = false;
        }
        markChanged();
        renderRoute({ keepScroll: true });
        toast('已解除绑定，转为普通技能', 'success', 3200);
        return;
      }
      const colon = value.indexOf(':');
      const kind = colon >= 0 ? value.slice(0, colon) : value;
      const markerId = colon >= 0 ? value.slice(colon + 1) : '';
      const binding = grantedByFor(kind, markerId);
      const owner = binding ? grantedSkillOwner(current, { grantedBy: binding }) : null;
      if (!binding || !owner) {
        toast('所选的法术基盘或标志物已不存在，请重新选择。', 'error', 3600);
        renderRoute({ keepScroll: true });
        return;
      }
      skill.grantedBy = binding;
      skill.equipped = true;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已将「${name}」绑定到「${owner.ownerName}」，不占法术位。`, 'success', 3200);
      return;
    }
    if (target.id === 'cloudShareIncludeGallery') {
      if (ui.cloud.share) ui.cloud.share.includeGallery = target.checked;
      return;
    }
    if (target.id === 'cloudPublishKind') {
      if (ui.cloud.publish) { applyWorkshopKindSelection(target.value); renderCloudDialog(); }
      return;
    }
    if (target.id === 'cloudPublishSource') {
      if (ui.cloud.publish) { applyWorkshopDraftFromSource(ui.cloud.publish.kind, target.value); renderCloudDialog(); }
      return;
    }
    if (target.id === 'cloudShareCodeInput') {
      ui.cloud.import.code = target.value;
      return;
    }
    if (target.id === 'rosterProfession') {
      const s = ui.roster;
      s.profession = target.value || 'all';
      s.error = '';
      loadShares(true);
      return;
    }
    if (target.id === 'partyMemberPick' && ui.roster.memberForm) {
      ui.roster.memberForm.cardCode = target.value;
      return;
    }
    if (target.id === 'importFile') {
      handleImportFile(target);
      return;
    }
    if (target.id === 'importXlsxFile') {
      handleXlsxImportFile(target);
      return;
    }
    if (target.id === 'profileImageUpload') {
      const files = Array.prototype.slice.call(target.files || []);
      target.value = '';
      uploadAppearanceImages(files);
      return;
    }
    if (target.matches('[data-action="change-item-format"]')) {
      applyItemFormatChange(target.value);
      return;
    }
    if (target.id === 'itemParseFormat' && ui.itemEditor && ui.itemEditor.mode === 'parse') {
      ui.itemEditor.formatChoice = target.value || '';
      if (ui.itemEditor.parsed && String(ui.itemEditor.text || '').trim()) parseItemRaw();
      return;
    }
    if (Object.prototype.hasOwnProperty.call(target.dataset, 'itemColumn') && (target.dataset.colField || 'value') === 'key') {
      commitItemColumnRename(target);
      return;
    }
    if (target.id === 'vitalCurrentInput') {
      const vitalKind = ui.statEditor ? vitalKindOfEditor(ui.statEditor.kind) : null;
      if (vitalKind === 'hp' || vitalKind === 'sp' || vitalKind === 'qi') applyVitalExpression(vitalKind, target.value);
      else if (vitalKind) applyVitalCurrent(vitalKind, target.value);
      return;
    }
    if (target.id === 'magicBonusInput') {
      const raw = target.value.trim();
      const result = applyMagicBonus(raw === '' ? null : raw);
      if (result) {
        const level = classSkillLevel(current, '魔法师');
        toast(result.manual
          ? `法术位加值已手动填写为 +${result.bonus}；法术位共 ${level} + ${result.bonus} = ${level + result.bonus} 个。`
          : `已恢复预设加值 +${result.bonus}；法术位共 ${level} + ${result.bonus} = ${level + result.bonus} 个。`);
      }
      return;
    }
    if (target.matches('[data-formula-input]')) {
      commitFormulaText(target.dataset.formulaInput, target.value);
      return;
    }
    if (target.id === 'skillParseProfession' && ui.skillParse) {
      ui.skillParse.codeChoice = target.value;
      ui.skillParse.draft = null;
      ui.skillParse.warnings = [];
      ui.skillParse.detected = null;
      if (String(ui.skillParse.text || '').trim()) parseSkillRaw(); else renderSkillParseDialog();
      return;
    }
    if (target.matches('[data-skill-effect-enabled]')) {
      setSkillEffectEnabled(target.dataset.skillEffectEnabled, target.checked);
      return;
    }
    if (target.matches('[data-skill-bonus-master]')) {
      setSkillBonusMaster(target.checked);
      return;
    }
    if (target.matches('[data-skill-effect-target]')) {
      if (target.value) updateSkillManualEffect(target.dataset.skillEffectTarget, { target: target.value });
      return;
    }
    if (target.matches('[data-skill-effect-formula]')) {
      commitSkillEffectFormula(target.dataset.skillEffectFormula, target.value);
      return;
    }
    if (target.matches('[data-skill-effect-snippet]')) {
      commitSkillEffectSnippet(target.dataset.skillEffectSnippet, target.value);
      return;
    }
    if (target.matches('[data-skill-effect-label]')) {
      updateSkillManualEffect(target.dataset.skillEffectLabel, { label: String(target.value || '').trim().slice(0, 40) });
      return;
    }
    if (target.matches('[data-marker-official-id]') && ui.markerDialog && ui.markerDialog.kind === 'link') {
      const id = target.dataset.markerOfficialId;
      const selected = new Set(ui.markerDialog.selected);
      if (target.checked) selected.add(id); else selected.delete(id);
      ui.markerDialog.selected = Array.from(selected);
      const option = target.closest('.marker-link-option');
      if (option) {
        option.classList.toggle('is-selected', target.checked);
        const stateLabel = option.querySelector('.marker-link-state');
        if (stateLabel) stateLabel.textContent = target.checked ? '已选择' : '选择';
      }
      const count = $('#markerLinkCount');
      if (count) count.textContent = String(ui.markerDialog.selected.length);
      const confirm = $('#markerDialog [data-action="confirm-marker-link"]');
      if (confirm) confirm.disabled = !officialLibrary.loaded || !ui.markerDialog.selected.length;
      return;
    }
    if (target.id === 'markerRawCandidate' && ui.markerDialog && ui.markerDialog.kind === 'markerPaste') {
      const index = Number(target.value);
      if (Number.isInteger(index) && ui.markerDialog.markers[index]) {
        ui.markerDialog.index = index;
        ui.markerDialog.draft = clone(ui.markerDialog.markers[index]);
        renderMarkerDialog();
      }
      return;
    }
    if (target.matches('[data-marker-effect-kind]') && ui.markerDialog && ui.markerDialog.kind === 'markerPaste' && ui.markerDialog.draft) {
      const index = Number(target.dataset.markerEffectKind);
      const effect = ui.markerDialog.draft.effects[index];
      if (effect) effect.kind = MAGIC_TOOLS.normalizeEnhancementKind(target.value);
      renderMarkerDialog();
      requestAnimationFrame(() => { const select = document.querySelector(`[data-marker-effect-kind="${index}"]`); if (select) select.focus(); });
      return;
    }
    if (target.matches('[data-rerender]')) {
      const bind = target.dataset.bind;
      commitField(target);
      if (bind === 'profile.cls') {
        ui.boostSelectedAttrs = [];
        ui.classKnowledgePick = '';
        const allowed = REF.subclasses[current.profile.cls] || [];
        if (current.profile.subclass && !allowed.includes(current.profile.subclass)) current.profile.subclass = '';
        reconcileTalentGrowth(current);
        reconcileKnowledgeGrowth(current);
      }
      if (bind === 'profile.origin') { ui.originKnowledgeMode = ''; reconcileKnowledgeGrowth(current); }
      markChanged();
      renderRoute({ keepScroll: true, focusBind: bind });
      return;
    }
    if (target.matches('[data-bind]') && target.tagName === 'SELECT') {
      commitField(target);
      afterFieldChanged(target, target.dataset.bind);
      return;
    }
    if (target.matches('[data-bind]')) {
      // Ensure an empty number field settles to a clean value on blur.
      if (target.dataset.num === 'true' && target.value !== '' && Number.isFinite(Number(target.value))) {
        const value = Number(target.value);
        pathSet(current, target.dataset.bind, target.dataset.int === 'true' ? Math.trunc(value) : value);
      }
    }
    if (target.matches('[data-bind][data-marker-rerender="true"]')) renderRoute({ keepScroll: true });
    else if (target.matches('[data-bind]') && /^skills\.\d+\.(?:name|fields\.特征)$/.test(target.dataset.bind || '') && current.profile && current.profile.cls === '魔法师') refreshSkillDetailOnly();
  }

  // ------------------------------------------------------------------------
  // Action handlers
  // ------------------------------------------------------------------------

  async function handleAction(element) {
    const action = element.dataset.action;

    if (action === 'insert-formula-ref') {
      let target = document.activeElement instanceof HTMLInputElement
        && (document.activeElement.matches('[data-formula-input]') || document.activeElement.classList.contains('vital-current-formula'))
        ? document.activeElement : ui.formulaTarget;
      if (!(target instanceof HTMLInputElement) || !document.contains(target)) {
        target = $('#vitalCurrentInput.vital-current-formula') || $('[data-formula-input]');
      }
      if (!target) { toast(uiCopy('GEN-01'), 'error', 3600); return; }
      const refName = element.dataset.ref || '';
      const start = typeof target.selectionStart === 'number' ? target.selectionStart : target.value.length;
      const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : start;
      target.value = target.value.slice(0, start) + refName + target.value.slice(end);
      const caret = start + refName.length;
      target.focus();
      try { target.setSelectionRange(caret, caret); } catch (error) { /* number inputs have no text selection */ }
      target.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    if (action === 'recalc-formula') {
      const path = element.dataset.path || '';
      if (!path) return;
      const input = $$('[data-formula-input]').find(el => el.dataset.formulaInput === path);
      const stored = pathGet(current, path);
      const text = input ? input.value : (stored && stored.formula ? stored.formula.text : '');
      commitFormulaText(path, text);
      return;
    }
    if (action === 'close-dialog') {
      const dialog = element.closest('dialog');
      if (dialog && dialog.id === 'itemDialog') ui.itemEditor = null;
      if (dialog) dialog.close('dismiss');
      return;
    }
    if (action === 'resolve-confirm') {
      const dialog = $('#confirmDialog');
      if (dialog && dialog.open) dialog.close(element.dataset.value || 'cancel');
      return;
    }
    if (action === 'top-menu-import' || action === 'top-menu-export' || action === 'top-menu-print') {
      const menu = $('#topMoreMenu');
      if (menu) menu.open = false;
      if (action === 'top-menu-import') $('#importBtn')?.click();
      else if (action === 'top-menu-export') $('#exportBtn')?.click();
      else $('#printBtn')?.click();
      return;
    }
    if (action === 'open-mobile-nav') {
      if ($('#sidebar')?.classList.contains('open')) closeNav();
      else openNav();
      return;
    }

    // Version management & hotfix updates
    if (action === 'open-update-dialog') { openUpdateDialog(); return; }
    if (action === 'update-check') { await checkAppUpdates({ silent: false }); return; }
    if (action === 'update-reload') { await reloadHotfixNow(); return; }
    if (action === 'update-banner-dismiss') {
      ui.update.banner = '';
      renderUpdateBanner();
      return;
    }
    if (action === 'update-ignore-installer') {
      const installer = ui.update.installer || (ui.update.manifest && ui.update.manifest.installer) || null;
      const client = cloudClient();
      const version = installer && installer.version ? String(installer.version) : '';
      if (client && typeof client.setDismissedInstallerVersion === 'function' && version) client.setDismissedInstallerVersion(version);
      ui.update.banner = '';
      renderUpdateBanner();
      if (ui.cloud.dialog === 'update') renderCloudDialog();
      toast(uiLabel('UI-UPD-IGNORED', '已忽略这个安装包版本'), 'success', 2600);
      return;
    }
    if (action === 'update-rollback') { await clearHotfixFallback(); return; }

    // Cloud account, official catalog sync, workshop & share
    if (action === 'sync-cloud-catalog') { await syncCloudCatalog(); return; }
    if (action === 'cloud-open-account') { openCloudAccountModal('login'); return; }
    if (action === 'cloud-account-tab') {
      ui.cloud.accountTab = element.dataset.tab === 'register' ? 'register' : 'login';
      ui.cloud.error = '';
      renderCloudDialog();
      return;
    }
    if (action === 'cloud-submit-auth') { await submitCloudAuth(); return; }
    if (action === 'cloud-logout') { logoutCloud(); return; }
    if (action === 'cloud-save-nickname') { await saveCloudNickname(); return; }
    if (action === 'cloud-change-password') { await changeCloudPassword(); return; }
    if (action === 'cloud-goto-workshop-mine') {
      if (!cloudSession()) { openCloudAccountModal('login'); return; }
      ui.cloud.workshop.mine = true;
      ui.cloud.workshop.loaded = false;
      const dlg = $('#cloudDialog');
      if (dlg && dlg.open) dlg.close();
      go('workshop');
      return;
    }
    if (action === 'cloud-goto-my-shares') { openCloudShareDialog(); return; }
    if (action === 'cloud-open-share') { openCloudShareDialog(); return; }
    if (action === 'cloud-open-import') { openCloudImportDialog(); return; }
    if (action === 'cloud-share-submit') { await submitCloudShare(); return; }
    if (action === 'cloud-refresh-shares') { await loadMyShares(); return; }
    if (action === 'cloud-copy-code') {
      const code = element.dataset.code || (ui.cloud.share.result && ui.cloud.share.result.code) || '';
      if (!code) return;
      const ok = await copyText(code);
      toast(ok ? `已复制分享码 ${code}` : '复制失败，请手动选中分享码复制。', ok ? 'success' : 'error', 3200);
      return;
    }
    if (action === 'cloud-copy-link') {
      const code = element.dataset.code || (ui.cloud.share.result && ui.cloud.share.result.code) || '';
      const client = cloudClient();
      if (!code || !client) return;
      const url = client.sharePageUrl(code);
      const ok = await copyText(url);
      toast(ok ? '已复制云端分享链接' : '复制失败，请手动复制链接。', ok ? 'success' : 'error', 3200);
      return;
    }
    if (action === 'cloud-delete-share') { await deleteCloudShare(element.dataset.code || ''); return; }
    if (action === 'cloud-import-share') { await importSharedCard(element.dataset.code || ''); return; }
    if (action === 'cloud-import-submit') {
      const input = $('#cloudShareCodeInput');
      if (input) ui.cloud.import.code = input.value;
      await importSharedCard(ui.cloud.import.code);
      return;
    }
    if (action === 'workshop-reload') { ui.cloud.workshop.loaded = false; await loadWorkshop(true); return; }
    if (action === 'workshop-set-kind') {
      const ws = ui.cloud.workshop;
      const kind = element.dataset.kind || 'all';
      ws.kind = ['all', 'skill', 'item', 'item_format'].includes(kind) ? kind : 'all';
      ws.loaded = false;
      await loadWorkshop(true);
      return;
    }
    if (action === 'workshop-set-profession') {
      ui.cloud.workshop.profession = element.dataset.profession || 'all';
      ui.cloud.workshop.loaded = false;
      await loadWorkshop(true);
      return;
    }
    if (action === 'workshop-toggle-mine') {
      const ws = ui.cloud.workshop;
      if (!ws.mine && !cloudSession()) {
        ui.cloud.afterLogin = 'workshop-mine';
        openCloudAccountModal('login');
        toast('登录云端账号后可以查看自己发布的工坊作品。', 'error', 4200);
        return;
      }
      ws.mine = !ws.mine;
      ws.loaded = false;
      await loadWorkshop(true);
      return;
    }
    if (action === 'workshop-toggle-detail') {
      const ws = ui.cloud.workshop;
      const id = element.dataset.id || '';
      ws.expandedId = ws.expandedId === id ? null : id;
      if (activeRoute === 'workshop') renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'workshop-add-skill') { await addWorkshopSkillToCurrent(element.dataset.id || ''); return; }
    if (action === 'workshop-add-item') { await addWorkshopItemToCurrent(element.dataset.id || '', element.dataset.location === 'warehouse' ? 'warehouse' : 'backpack'); return; }
    if (action === 'workshop-add-format') { await addWorkshopFormatToCurrent(element.dataset.id || ''); return; }
    if (action === 'workshop-edit') { await openWorkshopEdit(element.dataset.id || ''); return; }
    if (action === 'workshop-delete') { await deleteWorkshopOwnItem(element.dataset.id || ''); return; }
    if (action === 'workshop-send-skill') { await quickSendWorkshop('skill', element.dataset.id || ''); return; }
    if (action === 'workshop-send-item') { await quickSendWorkshop('item', (element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack') + ':' + (element.dataset.id || '')); return; }
    if (action === 'workshop-send-format') { await quickSendWorkshop('item_format', element.dataset.id || ''); return; }
    if (action === 'cloud-open-publish') {
      if (!cloudSession()) {
        ui.cloud.pendingPublish = { draft: null };
        ui.cloud.afterLogin = 'publish';
        openCloudAccountModal('login');
        toast('请先登录云端账号，再发布到创意工坊。', 'error', 4200);
        return;
      }
      await openWorkshopPublishBlank();
      return;
    }
    if (action === 'cloud-publish-submit') { await submitWorkshopPublish(); return; }

    // Roster: cloud character plaza & party GM view
    if (action === 'roster-goto') {
      const dlg = $('#cloudDialog');
      if (dlg && dlg.open) dlg.close('dismiss');
      ui.roster.tab = 'shares';
      go('roster');
      return;
    }
    if (action === 'roster-tab') {
      const s = ui.roster;
      s.tab = element.dataset.tab === 'parties' ? 'parties' : 'shares';
      if (s.tab === 'parties' && !s.parties.loaded && !s.parties.loading && !s.parties.error) { await loadParties(); }
      else if (s.tab === 'shares' && !s.loaded && !s.loading && !s.error) { await loadShares(); }
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'roster-reload') { ui.roster.error = ''; await loadShares(true); return; }
    if (action === 'roster-toggle-mine') {
      const s = ui.roster;
      if (!s.mine && !cloudSession()) {
        openCloudAccountModal('login');
        toast(uiLabel('UI-ROSTER-LOGIN-HINT', '登录后可以只看自己上传的云端角色卡。'), 'error', 4200);
        return;
      }
      s.mine = !s.mine;
      await loadShares(true);
      return;
    }
    if (action === 'roster-open-share') { await openCloudShareViewer(element.dataset.code || ''); return; }
    if (action === 'roster-copy-link') {
      const client = cloudClient();
      const code = element.dataset.code || '';
      if (!client || !code) return;
      const ok = await copyText(client.sharePageUrl(code));
      toast(ok ? '已复制云端分享链接' : '复制失败，请手动复制链接。', ok ? 'success' : 'error', 3200);
      return;
    }
    if (action === 'roster-import-local') {
      const code = element.dataset.code || '';
      const dlg = $('#rosterDialog');
      if (dlg && dlg.open) dlg.close('dismiss');
      await importSharedCard(code);
      return;
    }
    if (action === 'roster-add-to-party') { openJoinPartyForm(element.dataset.code || ''); return; }
    if (action === 'roster-preview-image') {
      const viewer = ui.roster.viewer;
      if (!viewer) return;
      viewer.previewIndex = Number(element.dataset.index) || 0;
      renderRosterDialog();
      return;
    }
    if (action === 'roster-preview-close') {
      if (ui.roster.viewer) ui.roster.viewer.previewIndex = -1;
      renderRosterDialog();
      return;
    }
    if (action === 'roster-overwrite-share') { await overwriteCloudShareFromViewer(element.dataset.code || ''); return; }
    if (action === 'roster-delete-share') { await deleteCloudShareFromViewer(element.dataset.code || ''); return; }
    if (action === 'party-reload') { ui.roster.parties.error = ''; await loadParties(true); return; }
    if (action === 'party-toggle-mine') {
      const p = ui.roster.parties;
      if (!p.mine && !cloudSession()) {
        openCloudAccountModal('login');
        toast(uiLabel('UI-PARTY-LOGIN-HINT', '登录后可以只看自己创建的跑团小队。'), 'error', 4200);
        return;
      }
      p.mine = !p.mine;
      await loadParties(true);
      return;
    }
    if (action === 'party-new') {
      const session = cloudSession();
      if (!session) {
        openCloudAccountModal('login');
        toast('请先登录云端账号，再创建跑团小队。', 'error', 4200);
        return;
      }
      ui.roster.tab = 'parties';
      ui.roster.partyForm = { mode: 'create', name: '', description: '', gmName: (session.user && (session.user.nickname || '')) || '', busy: false, error: '' };
      ui.roster.joinForm = null;
      if (activeRoute === 'roster') {
        renderRoute({ keepScroll: true });
        requestAnimationFrame(() => { const el = $('#partyFormName'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } });
      }
      return;
    }
    if (action === 'party-form-cancel') {
      ui.roster.partyForm = null;
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'party-form-submit') { await submitPartyForm(); return; }
    if (action === 'party-open') { await openPartyDetail(element.dataset.code || ''); return; }
    if (action === 'party-open-code') {
      const input = $('#partyCodeOpenInput');
      const raw = input ? input.value : (ui.roster.openCode || '');
      const client = cloudClient();
      const code = client && client.extractPartyCode ? client.extractPartyCode(raw) : String(raw || '').trim().toUpperCase();
      if (!code) { toast('请输入 6 位小队码，或粘贴完整的小队链接。', 'error', 4200); return; }
      ui.roster.openCode = '';
      await openPartyDetail(code);
      return;
    }
    if (action === 'party-back') {
      const s = ui.roster;
      s.detail = null;
      s.selectedCode = '';
      s.detailError = '';
      s.detailLoading = false;
      s.partyForm = null;
      s.memberForm = null;
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'party-detail-refresh') {
      const code = ui.roster.selectedCode;
      if (code) await openPartyDetail(code, { force: true });
      return;
    }
    if (action === 'party-copy-link') {
      const client = cloudClient();
      const code = element.dataset.code || ui.roster.selectedCode || '';
      if (!client || !code) return;
      const ok = await copyText(client.partyPageUrl(code));
      toast(ok ? '已复制 GM 网页链接' : '复制失败，请手动复制链接。', ok ? 'success' : 'error', 3200);
      return;
    }
    if (action === 'party-edit-open') {
      const s = ui.roster;
      const party = s.detail;
      if (!party) return;
      if (!cloudSession()) { openCloudAccountModal('login'); return; }
      s.partyForm = { mode: 'edit', name: party.name || '', description: party.description || '', gmName: party.gmName || '', busy: false, error: '' };
      if (activeRoute === 'roster') {
        renderRoute({ keepScroll: true });
        requestAnimationFrame(() => { const el = $('#partyFormName'); if (el) { el.focus(); el.scrollIntoView({ block: 'center' }); } });
      }
      return;
    }
    if (action === 'party-delete') { await deleteCurrentParty(); return; }
    if (action === 'party-add-open') {
      const s = ui.roster;
      if (!cloudSession()) {
        openCloudAccountModal('login');
        toast('请先登录云端账号，再添加角色入队。', 'error', 4200);
        return;
      }
      s.memberForm = { open: true, cardCode: '', manualCode: '', roleNote: '', cards: [], cardsLoading: true, cardsError: '', busy: false, error: '' };
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      loadPartyPickerCards();
      requestAnimationFrame(() => { const el = $('#partyMemberCodeInput'); if (el) el.focus(); });
      return;
    }
    if (action === 'party-add-cancel') {
      ui.roster.memberForm = null;
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'party-add-submit') { await submitPartyMember(); return; }
    if (action === 'party-remove-member') { await removePartyMember(element.dataset.code || '', element.dataset.cardCode || ''); return; }
    if (action === 'party-join-cancel') {
      ui.roster.joinForm = null;
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'party-join-submit') { await submitJoinParty(); return; }

    // Appearance images & avatar
    if (action === 'profile-avatar-click') {
      const profile = current.profile || {};
      const images = currentAppearanceImages();
      const avatarId = profile.avatarImageId && images.some(img => img && img.id === profile.avatarImageId) ? profile.avatarImageId : '';
      if (avatarId) { openAvatarCropDialog(avatarId); return; }
      if (images.length) { openImageLightbox(images[0].id); return; }
      if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法上传外貌图片', 'error', 4200); return; }
      ensureImageUploadInput().click();
      return;
    }
    if (action === 'trigger-image-upload') {
      if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法上传外貌图片', 'error', 4200); return; }
      ensureImageUploadInput().click();
      return;
    }
    if (action === 'open-image-lightbox') {
      openImageLightbox(element.dataset.imageId);
      return;
    }
    if (action === 'lightbox-step') {
      stepImageLightbox(Number(element.dataset.delta) < 0 ? -1 : 1);
      return;
    }
    if (action === 'open-avatar-crop') {
      openAvatarCropDialog(element.dataset.imageId);
      return;
    }
    if (action === 'crop-avatar-preset') {
      applyAvatarCropPreset(element.dataset.preset || 'reset');
      return;
    }
    if (action === 'confirm-avatar-crop') {
      await confirmAvatarCrop();
      return;
    }
    if (action === 'close-image-dialog') {
      closeImageDialog();
      return;
    }
    if (action === 'delete-appearance-image') {
      await deleteAppearanceImage(element.dataset.imageId || (ui.imageDialog && ui.imageDialog.imageId) || '');
      return;
    }
    if (action === 'clear-character-avatar') {
      await clearCharacterAvatar();
      return;
    }
    if (action === 'export-char-with-images') {
      await exportCurrentWithImages();
      return;
    }

    // Mobile view tabs & workbench pane switching
    if (action === 'mobile-pane-back') {
      const pane = element.dataset.pane;
      if (pane === 'skills' || pane === 'library' || pane === 'items') setMobilePane(pane, 'list', true);
      return;
    }
    if (action === 'switch-attr-tab') {
      const tab = element.dataset.tab;
      if (!['special', 'knowledge', 'reference'].includes(tab)) return;
      ui.attrMobileTab = tab;
      const shell = $('.attr-lower-shell');
      if (shell) {
        shell.classList.remove('mobile-tab-special', 'mobile-tab-knowledge', 'mobile-tab-reference');
        shell.classList.add('mobile-tab-' + tab);
      } else { renderRoute({ keepScroll: true }); return; }
      syncMobileTabs('.attr-mobile-tabs .mobile-section-tab', tab);
      return;
    }
    if (action === 'switch-traits-tab') {
      const tab = element.dataset.tab;
      if (!['auto', 'custom', 'origin'].includes(tab)) return;
      ui.traitsMobileTab = tab;
      const layout = $('.trait-layout');
      if (layout) {
        layout.classList.remove('mobile-tab-auto', 'mobile-tab-custom', 'mobile-tab-origin');
        layout.classList.add('mobile-tab-' + tab);
      } else { renderRoute({ keepScroll: true }); return; }
      syncMobileTabs('.traits-mobile-tabs .mobile-section-tab', tab);
      return;
    }
    if (action === 'switch-relations-tab') {
      const tab = element.dataset.tab;
      if (tab !== 'allies' && tab !== 'grudges') return;
      ui.relationsMobileTab = tab;
      const columns = $('.relations-columns');
      if (columns) {
        columns.classList.remove('mobile-tab-allies', 'mobile-tab-grudges');
        columns.classList.add('mobile-tab-' + tab);
      } else { renderRoute({ keepScroll: true }); return; }
      syncMobileTabs('.relations-mobile-tabs .mobile-section-tab', tab);
      return;
    }
    if (action === 'switch-profile-tab') {
      const tab = element.dataset.tab;
      if (!['appearance', 'background', 'journal'].includes(tab)) return;
      ui.profileMobileTab = tab;
      const lower = $('.profile-lower');
      if (lower) {
        lower.classList.remove('mobile-tab-appearance', 'mobile-tab-background', 'mobile-tab-journal');
        lower.classList.add('mobile-tab-' + tab);
      } else { renderRoute({ keepScroll: true }); return; }
      syncMobileTabs('.profile-mobile-tabs .mobile-section-tab', tab);
      return;
    }
    if (action === 'reveal-custom-attr') {
      const attrs = Array.isArray(current.customAttrs) ? current.customAttrs : [];
      const nextIndex = attrs.findIndex((attr, index) => !isCustomAttrActive(attr, index));
      if (nextIndex < 0) return;
      if (!Array.isArray(ui.revealedCustomAttrs)) ui.revealedCustomAttrs = [];
      if (!ui.revealedCustomAttrs.includes(nextIndex)) ui.revealedCustomAttrs.push(nextIndex);
      ui.attrMobileTab = 'special';
      renderRoute({ keepScroll: true });
      requestAnimationFrame(() => {
        const input = $(`.custom-grid [data-bind="customAttrs.${nextIndex}.name"]`);
        if (input) {
          if (typeof input.scrollIntoView === 'function') input.scrollIntoView({ block: 'center', behavior: 'smooth' });
          input.focus();
          if (typeof input.select === 'function') input.select();
        }
      });
      return;
    }

    // Navigation
    if (action === 'go-profile') return go('profile');
    if (action === 'go-skills') return go('skills');
    if (action === 'go-attributes') return go('attributes');
    if (action === 'go-items') return go('items');
    if (action === 'go-traits') return go('traits');
    if (action === 'go-knowledge') return go('attributes', { scrollTo: 'knowledge' });
    if (action === 'go-attr') { ui.selectedAttr = element.dataset.key || 'strength'; ui.pendingAttrEditor = ui.selectedAttr; return go('attributes'); }

    // Skills
    if (action === 'open-skill') {
      ui.skillQuery = '';
      ui.skillFilter = 'all';
      ui.skillsTab = 'list';
      ui.selectedSkillId = element.dataset.id || null;
      resetSkillDetailViewState();
      return go('skills', { focusSelector: '.skill-title-input' });
    }
    if (action === 'add-skill') {
      openSkillPicker();
      return;
    }
    if (action === 'close-skill-dialog') {
      ui.skillParse = null;
      const dialog = $('#skillDialog');
      if (dialog && dialog.open) dialog.close();
      return;
    }
    if (action === 'open-skill-parse') {
      const mode = element.dataset.mode === 'apply' ? 'apply' : 'create';
      openSkillParseDialog({ mode, skillId: element.dataset.id || null, code: element.dataset.profession || '' });
      return;
    }
    if (action === 'switch-skills-tab') {
      ui.skillsTab = element.dataset.tab === 'core' ? 'core' : 'list';
      renderRoute({ keepScroll: false });
      return;
    }
    if (action === 'save-linkage-summary' || action === 'reset-linkage-summary') {
      const linkageId = element.dataset.linkageId || '';
      const row = getSelectedRow();
      if (!row || !linkageId) return;
      if (action === 'reset-linkage-summary') {
        const map = current.linkageSummaries && typeof current.linkageSummaries === 'object' && !Array.isArray(current.linkageSummaries) ? current.linkageSummaries : null;
        if (map && Object.prototype.hasOwnProperty.call(map, linkageId)) delete map[linkageId];
        if (map && !Object.keys(map).length) delete current.linkageSummaries;
        markChanged();
        refreshSkillDetailPreservingLinkages();
        toast('已恢复自动识别摘要', 'success', 2800);
        return;
      }
      const editor = element.closest('.linkage-summary-editor');
      const input = (editor && editor.querySelector('[data-linkage-summary-input]'))
        || Array.from($$('#skillDetail [data-linkage-summary-input]')).find(node => node.dataset.linkageSummaryInput === linkageId);
      const value = String(input ? input.value : '').trim().slice(0, 160);
      const derived = computeCharacter(current);
      const catalog = FORMULA.buildCatalog(current);
      const linkages = collectSkillLinkagesForRow(row, derived, catalog);
      const item = [...(linkages.grant || []), ...(linkages.specific || []), ...(linkages.global || [])].find(entry => entry && entry.id === linkageId) || null;
      const autoSummary = item && typeof item.autoSummary === 'string' ? item.autoSummary.trim() : '';
      const map = current.linkageSummaries && typeof current.linkageSummaries === 'object' && !Array.isArray(current.linkageSummaries) ? current.linkageSummaries : {};
      if (!value || (autoSummary && value === autoSummary)) delete map[linkageId];
      else map[linkageId] = value.slice(0, 160);
      if (Object.keys(map).length) current.linkageSummaries = map;
      else delete current.linkageSummaries;
      markChanged();
      refreshSkillDetailPreservingLinkages();
      toast('已保存联动缩略描述（同来源联动已同步更新）', 'success', 2800);
      return;
    }
    if (action === 'parse-skill-raw') {
      parseSkillRaw();
      return;
    }
    if (action === 'confirm-skill-parse') {
      confirmSkillParse();
      return;
    }
    if (action === 'add-skill-calc') {
      addSkillManualEffect('calc');
      return;
    }
    if (action === 'add-skill-bonus') {
      addSkillManualEffect('bonus');
      return;
    }
    if (action === 'remove-skill-effect') {
      removeSkillManualEffect(element.dataset.id);
      return;
    }
    if (action === 'reset-skill-effect') {
      resetSkillEffect(element.dataset.key);
      return;
    }
    if (action === 'delete-skill-effect') {
      deleteSkillEffect(element.dataset.key);
      return;
    }
    if (action === 'clear-skill-effect-orphans') {
      clearSkillEffectOrphans();
      return;
    }
    if (action === 'create-skill-of') {
      createSkillOfProfession(element.dataset.profession);
      return;
    }
    if (action === 'select-skill') {
      ui.selectedSkillId = element.dataset.id || null;
      resetSkillDetailViewState();
      refreshSkillListOnly(true);
      refreshSkillDetailOnly();
      setMobilePane('skills', 'detail', true);
      return;
    }
    if (action === 'set-skill-filter') {
      ui.skillFilter = element.dataset.filter || 'all';
      ensureSkillSelection(true);
      updateSearchClearVisibility();
      updateSkillResults(false);
      return;
    }
    if (action === 'clear-skill-search' || action === 'reset-skill-search') {
      resetSkillSearch();
      if (action === 'reset-skill-search') $('#skillSearch')?.focus();
      return;
    }
    if (action === 'toggle-favorite') {
      const row = getSelectedRow();
      if (!row) return;
      row.skill.favorite = !row.skill.favorite;
      markChanged();
      refreshSkillListOnly(true);
      refreshSkillDetailOnly();
      return;
    }
    if (action === 'toggle-grant-equipped') {
      const skill = current.skills.find(item => item.id === element.dataset.id);
      if (!skill) return;
      const owner = grantedSkillOwner(current, skill);
      if (!owner) return;
      const name = String(skill.name || '').trim() || '未命名标志物法术';
      if (!owner.ownerActive) {
        toast(uiCopyLine('MAG-17', 2, { 法术名: name, 标志物名: owner.ownerName }), 'error', 5200);
        return;
      }
      skill.equipped = skill.equipped === false;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(skill.equipped ? `已置顶「${name}」。` : `已取消置顶「${name}」，记录保留。`, 'success', 2600);
      return;
    }
    if (action === 'toggle-skill-equipped') {
      const skill = current.skills.find(s => s.id === element.dataset.id);
      if (!skill) return;
      const state = skillEquipState(current, skill);
      if (!state.toggle) return;
      if (!state.active) {
        const def = getSkillProfession(skill.professionCode);
        const category = def.code === 'yineng' ? skillCategoryOf(skill) : 'general';
        const capacity = equipCapacityFor(current, def.code, category);
        const activeCount = countEquippedSkills(current, def.code, category);
        if (activeCount >= capacity) {
          toast(`无法装配：${def.name}的${def.skillType}栏位已满（已装配 ${activeCount} / 上限 ${capacity}）。请先取消一项已装配的同栏位技能。`, 'error', 5200);
          return;
        }
        skill.equipped = true;
      } else {
        skill.equipped = false;
      }
      markChanged();
      renderRoute({ keepScroll: true });
      const bonusText = skill.equipped ? describeSkillBonuses(skill) : '';
      toast(`${skill.equipped ? `已装配「${skill.name.trim() || '未命名技能'}」并置顶` : `已取消装配「${skill.name.trim() || '未命名技能'}」`}${bonusText ? `；已应用属性加成：${bonusText}（可在技能详情单独关闭）` : ''}`);
      return;
    }
    if (action === 'set-magic-base') {
      const code = element.dataset.code || '';
      if (!MAGIC_BASE_BY_CODE[code]) return;
      if (current.skillSettings.magicBase === code) return;
      const next = clone(current);
      next.skillSettings.magicBase = code;
      const nextCap = equipCapacityFor(next, 'mofa');
      const active = countEquippedSkills(current, 'mofa');
      if (active > nextCap) {
        toast(uiCopyLine('MAG-17', 1, { 新上限: nextCap, 已装配: active }), 'error', 5600);
        return;
      }
      current.skillSettings.magicBase = code;
      markChanged();
      renderRoute({ keepScroll: true });
      const nextBase = getMagicBase(current.skillSettings);
      const bonus = magicBonusFor(current);
      toast(`法术基盘底板已改为「${nextBase.label}」：等级 ${classSkillLevel(current, '魔法师')} + ${magicBonusIsManual(current) ? '手动加值' : '预设加值'} ${bonus} = ${nextCap} 个法术位`);
      return;
    }
    if (action === 'adjust-magic-bonus') {
      const delta = Number(element.dataset.delta) || 0;
      if (!delta) return;
      const result = applyMagicBonus(magicBonusFor(current) + delta);
      if (result) toast(`法术位加值已改为 +${result.bonus}（手动填写）；当前法术位共 ${classSkillLevel(current, '魔法师') + result.bonus} 个。`);
      return;
    }
    if (action === 'select-marker') {
      ui.selectedMarkerId = element.dataset.id || null;
      renderRoute({ keepScroll: true });
      if (window.innerWidth <= 820) $('#markerEditor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (action === 'add-magic-core' || action === 'add-magic-marker') {
      if (!current.profile || current.profile.cls !== '魔法师') {
        toast('标志物栏属于魔法师的法术基盘；请先在基础档案选择魔法师。', 'error', 4200);
        return;
      }
      if (action === 'add-magic-core') {
        if (current.skillSettings.magicCore) {
          ui.selectedMarkerId = current.skillSettings.magicCore.id;
          renderRoute({ keepScroll: true });
          toast(uiCopyLine('MAG-16', 6));
          return;
        }
        const core = normalizeMarker({ id: uid('marker'), name: '', quality: '', description: '', equipped: true, addedSpells: [], enhancements: [], notes: '' });
        current.skillSettings.magicCore = core;
        ui.selectedMarkerId = core.id;
        markChanged();
        renderRoute({ keepScroll: true });
        toast(uiCopyLine('MAG-16', 0));
        return;
      }
      const cap = magicMarkerCapacityFor(current);
      const canEquip = equippedMarkerCount(current) < cap;
      const marker = normalizeMarker({ id: uid('marker'), name: '', quality: '', description: '', equipped: canEquip, addedSpells: [], enhancements: [], notes: '' });
      current.skillSettings.magicMarkers.push(marker);
      ui.selectedMarkerId = marker.id;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(canEquip ? uiCopyLine('MAG-16', 1) : uiCopyLine('MAG-16', 2, { 已装载: equippedMarkerCount(current), 上限: cap }), 'success', canEquip ? 3600 : 4800);
      return;
    }
    if (action === 'toggle-marker-equipped') {
      const marker = current.skillSettings.magicMarkers.find(item => item.id === element.dataset.id);
      if (!marker) return;
      if (!marker.equipped) {
        const cap = magicMarkerCapacityFor(current);
        const on = equippedMarkerCount(current);
        if (on >= cap) {
          toast(uiCopyLine('MAG-16', 3, { 已装载: on, 上限: cap }), 'error', 5600);
          return;
        }
        marker.equipped = true;
      } else {
        marker.equipped = false;
      }
      markChanged();
      renderRoute({ keepScroll: true });
      if (ui.markerDialog && ui.markerDialog.kind === 'edit') renderMarkerDialog();
      toast(marker.equipped ? uiCopyLine('MAG-16', 4, { 名称: marker.name.trim() || '未命名标志物' }) : uiCopyLine('MAG-16', 5, { 名称: marker.name.trim() || '未命名标志物' }), 'success', 4200);
      return;
    }
    if (action === 'delete-marker') {
      const id = element.dataset.id || '';
      const settings = current.skillSettings;
      const isCore = Boolean(settings.magicCore && settings.magicCore.id === id);
      const index = isCore ? -1 : settings.magicMarkers.findIndex(marker => marker.id === id);
      if (!isCore && index < 0) return;
      const marker = isCore ? settings.magicCore : settings.magicMarkers[index];
      const kind = isCore ? 'core' : 'marker';
      const name = marker.name.trim() || (isCore ? '未命名核心标志物' : '未命名标志物');
      const boundCount = skillsGrantedBy(current, kind, marker.id).length;
      const ok = await confirmAction({
        title: isCore ? '移除核心标志物？' : '删除这个标志物？',
        text: boundCount > 0
          ? '该标志物当前绑定了 ' + boundCount + ' 项法术；删除标志物后这些法术不会丢失，会自动解除绑定并转为普通未装配技能。'
          : '确定移除这个标志物吗？',
        confirmLabel: isCore ? '移除核心标志物' : '删除标志物',
      });
      if (!ok) return;
      const unbound = unbindSkillsFor(current, kind, marker.id);
      if (isCore) settings.magicCore = null; else settings.magicMarkers.splice(index, 1);
      if (ui.selectedMarkerId === id) ui.selectedMarkerId = null;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已移除「${name}」${unbound ? `，${unbound} 项法术已转为普通未装配技能` : ''}`);
      return;
    }
    if (action === 'add-marker-spell-blank') {
      const binding = grantedByFor(element.dataset.ownerKind || '', element.dataset.markerId || '');
      if (!binding) return;
      const skill = makeMageSkill({ name: '', fields: {}, notes: '' }, binding, { idPrefix: 'skill' });
      current.skills.push(skill);
      markChanged();
      ui.selectedSkillId = skill.id;
      ui.skillsTab = 'list';
      renderRoute({ keepScroll: true });
      toast('已添加一项空白可编辑法术，并放到技能列表；请到技能详情填写名称与八个栏目。它不占法术位。', 'success', 4000);
      requestAnimationFrame(() => $('#skillDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      return;
    }
    if (action === 'open-marker-parse') {
      openMarkerSpellDialog(element.dataset.ownerKind || '', element.dataset.markerId || '');
      return;
    }
    if (action === 'open-marker-link') {
      openMarkerOfficialDialog(element.dataset.ownerKind || '', element.dataset.markerId || '');
      return;
    }
    if (action === 'bind-existing-skill') {
      const ownerKind = element.dataset.ownerKind || '';
      const markerId = element.dataset.markerId || '';
      const binding = grantedByFor(ownerKind, markerId);
      const owner = binding ? grantedSkillOwner(current, { grantedBy: binding }) : null;
      if (!binding || !owner) return;
      const row = element.closest('.marker-bind-existing-row');
      const select = row ? row.querySelector('[data-bind-existing-select]') : null;
      const skillId = select ? select.value : '';
      const skill = current.skills.find(item => item.id === skillId);
      if (!skill) { toast('请先在下拉框里选择一项尚未绑定的技能。', 'error', 3600); return; }
      if (skill.grantedBy) { toast('这项技能已经绑定了来源。', 'error', 3600); return; }
      skill.grantedBy = binding;
      skill.equipped = true;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已将「${String(skill.name || '').trim() || '未命名技能'}」绑定到「${owner.ownerName}」。`, 'success', 3200);
      return;
    }
    if (action === 'unbind-marker-skill') {
      const skill = current.skills.find(item => item.id === element.dataset.id);
      if (!skill || !skill.grantedBy) return;
      delete skill.grantedBy;
      skill.equipped = false;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已解除「${String(skill.name || '').trim() || '未命名技能'}」的绑定，转为普通未装配技能。`, 'success', 3600);
      return;
    }
    if (action === 'open-marker-raw-parse') {
      openMarkerRawDialog(element.dataset.path || '');
      return;
    }
    if (action === 'add-marker-from-raw') {
      if (!current.profile || current.profile.cls !== '魔法师') {
        toast('标志物栏属于魔法师的职业核心；请先在基础档案选择魔法师。', 'error', 4200);
        return;
      }
      const cap = magicMarkerCapacityFor(current);
      const canEquip = equippedMarkerCount(current) < cap;
      const marker = normalizeMarker({ id: uid('marker'), name: '', quality: '', description: '', equipped: canEquip, addedSpells: [], enhancements: [], notes: '' });
      current.skillSettings.magicMarkers.push(marker);
      const markerIndex = current.skillSettings.magicMarkers.length - 1;
      ui.selectedMarkerId = marker.id;
      markChanged();
      renderRoute({ keepScroll: true });
      openMarkerRawDialog(`skillSettings.magicMarkers.${markerIndex}`);
      if (!canEquip) toast(uiCopyLine('MAG-16', 2, { 已装载: equippedMarkerCount(current), 上限: cap }), 'success', 4800);
      return;
    }
    if (action === 'parse-marker-original') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'markerPaste') return;
      const textarea = $('#markerRawMarkerPaste');
      const source = textarea ? textarea.value : (state.text || '');
      state.text = source;
      if (!source.trim()) {
        state.markers = [];
        state.draft = null;
        renderMarkerDialog();
        toast(uiCopyLine('MD-03', 0), 'error', 3600);
        return;
      }
      const parsed = MAGIC_TOOLS.parseMarkerText(source);
      state.markers = parsed.markers;
      state.index = 0;
      state.draft = state.markers.length ? clone(state.markers[0]) : null;
      renderMarkerDialog();
      if (state.draft) {
        const effectCount = state.draft.effects.length;
        toast(uiCopyLine('MD-03', 1, { 标志物数量: state.markers.length, 名称: state.draft.name || '未命名', 效果数: effectCount }), 'success', 4600);
      } else {
        toast(uiCopyLine('MD-03', 2), 'error', 3600);
      }
      return;
    }
    if (action === 'add-marker-raw-effect') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'markerPaste' || !state.draft) return;
      state.draft.effects.push({ id: uid('draft_effect'), kind: '', target: '', text: '' });
      renderMarkerDialog();
      return;
    }
    if (action === 'remove-marker-raw-effect') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'markerPaste' || !state.draft) return;
      const index = Number(element.dataset.index);
      if (!Number.isInteger(index) || index < 0 || index >= state.draft.effects.length) return;
      state.draft.effects.splice(index, 1);
      renderMarkerDialog();
      return;
    }
    if (action === 'confirm-marker-raw') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'markerPaste' || !state.draft) return;
      const marker = pathGet(current, state.path);
      if (!marker || typeof marker !== 'object' || Array.isArray(marker)) return;
      const draft = state.draft;
      const name = String(draft.name || '').trim();
      if (!name) {
        toast(uiCopyLine('MD-03', 3), 'error', 3800);
        $('#markerRawName')?.focus();
        return;
      }
      const pending = (draft.effects || []).map((effect, index) => ({ ...(effect || {}), _index: index })).filter(effect => String(effect.text || '').trim());
      const missingKind = pending.some(effect => !MARKER_ENHANCEMENT_KINDS.includes(MAGIC_TOOLS.normalizeEnhancementKind(effect.kind)));
      if (missingKind) {
        const bad = pending.find(effect => !MARKER_ENHANCEMENT_KINDS.includes(MAGIC_TOOLS.normalizeEnhancementKind(effect.kind)));
        toast(uiCopyLine('MD-03', 4, { 序号: bad._index + 1 }), 'error', 4600);
        const select = document.querySelector(`[data-marker-effect-kind="${bad._index}"]`);
        if (select) { select.scrollIntoView({ block: 'center' }); select.focus(); }
        return;
      }
      const featureMissing = pending.find(effect => MAGIC_TOOLS.normalizeEnhancementKind(effect.kind) === 'feature' && !String(effect.target || '').trim());
      if (featureMissing) {
        toast(uiCopyLine('MD-03', 5, { 序号: featureMissing._index + 1 }), 'error', 4800);
        const input = document.querySelector(`[data-marker-effect-target="${featureMissing._index}"]`);
        if (input) { input.scrollIntoView({ block: 'center' }); input.focus(); }
        return;
      }
      marker.name = name;
      marker.quality = String(draft.quality || '').trim();
      marker.description = String(draft.description || '').trim();
      pending.forEach(effect => {
        const kind = MAGIC_TOOLS.normalizeEnhancementKind(effect.kind);
        marker.enhancements.push(normalizeMarkerEnhancement({ id: uid('enh'), kind, target: kind === 'feature' ? String(effect.target || '').trim() : '', effect: String(effect.text || '').trim() }));
      });
      const ownerKind = state.path === 'skillSettings.magicCore' ? 'core' : 'marker';
      const binding = grantedByFor(ownerKind, marker.id);
      let importedSpells = 0;
      if (binding) {
        for (const rawGrant of Array.isArray(draft.addedSpells) ? draft.addedSpells : []) {
          if (!rawGrant || typeof rawGrant !== 'object' || Array.isArray(rawGrant)) continue;
          const skill = makeMageSkill(rawGrant, binding, { keepId: true, idPrefix: 'grant' });
          const existing = current.skills.find(item => item.id === skill.id);
          if (existing) {
            if (!existing.grantedBy) existing.grantedBy = binding;
            continue;
          }
          current.skills.push(skill);
          importedSpells += 1;
        }
      }
      marker.addedSpells = [];
      markChanged();
      const dialog = $('#markerDialog');
      if (dialog && dialog.open) dialog.close('saved');
      renderRoute({ keepScroll: true });
      toast(uiCopyLine('MD-03', 6, { 名称: name, 数量: pending.length }) + (importedSpells ? `；并导入 ${importedSpells} 项给予法术` : ''), 'success', 4600);
      return;
    }
    if (action === 'parse-marker-raw') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'paste') return;
      const textarea = $('#markerRawPaste');
      const source = textarea ? textarea.value : (state.text || '');
      state.text = source;
      if (!source.trim()) {
        state.draft = null;
        state.warnings = [];
        renderMarkerDialog();
        toast('请先粘贴技能原文，再点解析。', 'error', 3600);
        return;
      }
      const parsed = MAGIC_TOOLS.parseMageSpellText(source);
      state.draft = { name: parsed.name, fields: { ...parsed.fields } };
      state.warnings = Array.isArray(parsed.warnings) ? parsed.warnings : [];
      renderMarkerDialog();
      const nameInput = $('#markerDraftName');
      if (nameInput && !nameInput.value.trim()) requestAnimationFrame(() => nameInput.focus());
      toast(state.warnings.length ? `已解析并生成预览，有 ${state.warnings.length} 条提示；可直接在预览里修改后加入。` : '原文解析完成，已生成可编辑的八个法术栏目；请核对后加入。', 'success', 3200);
      return;
    }
    if (action === 'confirm-marker-parse') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'paste' || !state.draft) return;
      const binding = grantedByFor(state.ownerKind, state.markerId);
      if (!binding) return;
      const name = String(state.draft.name || '').trim();
      if (!name) {
        toast('请填写法术名称后再加入。', 'error', 3600);
        $('#markerDraftName')?.focus();
        return;
      }
      const skill = makeMageSkill({ name, fields: state.draft.fields, notes: '' }, binding, { idPrefix: 'skill' });
      current.skills.push(skill);
      markChanged();
      const dialog = $('#markerDialog');
      if (dialog && dialog.open) dialog.close('saved');
      ui.selectedSkillId = skill.id;
      ui.skillsTab = 'list';
      renderRoute({ keepScroll: true });
      requestAnimationFrame(() => $('#skillDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      toast(uiCopyLine('PD-02', 4), 'success', 4200);
      return;
    }
    if (action === 'add-marker-enhancement') {
      const path = element.dataset.path || '';
      const marker = pathGet(current, path);
      if (!marker || !Array.isArray(marker.enhancements)) return;
      const kind = MARKER_ENHANCEMENT_KINDS.includes(element.dataset.kind) ? element.dataset.kind : '';
      marker.enhancements.push(normalizeMarkerEnhancement({ id: uid('enh'), kind, target: '', effect: '' }));
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已添加一条「${MARKER_ENHANCEMENT_LABELS[kind] || '效果'}」记录，请填写效果原文${kind === 'feature' ? '与适用检索（特征或法术名）' : ''}；它只作提醒，不自动改数值。`, 'success', 3600);
      return;
    }
    if (action === 'delete-marker-enhancement') {
      const marker = pathGet(current, element.dataset.path || '');
      const index = Number(element.dataset.index);
      if (!marker || !Array.isArray(marker.enhancements) || !Number.isInteger(index) || index < 0 || index >= marker.enhancements.length) return;
      marker.enhancements.splice(index, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'reload-marker-library') {
      await loadOfficialLibrary(true);
      return;
    }
    if (action === 'confirm-marker-link') {
      const state = ui.markerDialog;
      if (!state || state.kind !== 'link' || !officialLibrary.loaded) return;
      const binding = grantedByFor(state.ownerKind, state.markerId);
      const owner = binding ? grantedSkillOwner(current, { grantedBy: binding }) : null;
      if (!binding || !owner) return;
      const existing = new Set(skillsGrantedBy(current, state.ownerKind, state.markerId).map(skill => skill.officialSkillId).filter(Boolean));
      const added = [];
      const addedIds = [];
      let reused = 0;
      state.selected.slice().forEach(id => {
        if (existing.has(id)) return;
        const item = officialLibrary.items.find(entry => entry.id === id && entry.professionCode === 'mofa');
        if (!item) return;
        const reusable = current.skills.find(skill => !skill.grantedBy && skill.professionCode === 'mofa' && skill.officialSkillId === item.id);
        if (reusable) {
          reusable.grantedBy = binding;
          reusable.equipped = true;
          reused += 1;
          existing.add(id);
          added.push(item.name);
          addedIds.push(reusable.id);
          return;
        }
        const skill = makeMageSkill({ name: item.name, fields: item.fields, notes: '', officialSkillId: item.id }, binding, { idPrefix: 'skill' });
        current.skills.push(skill);
        existing.add(id);
        added.push(item.name);
        addedIds.push(skill.id);
      });
      if (!added.length) {
        toast('这些官方法术已绑定到当前来源，或尚未选择要添加的法术。', 'error', 3600);
        return;
      }
      markChanged();
      const dialog = $('#markerDialog');
      if (dialog && dialog.open) dialog.close('saved');
      if (addedIds.length) ui.selectedSkillId = addedIds[0];
      renderRoute({ keepScroll: true });
      requestAnimationFrame(() => $('#skillDetail')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      toast(`已为「${owner.ownerName}」准备 ${added.length} 项可编辑法术${reused ? `（其中 ${reused} 项复用了已有未绑定技能）` : ''}：${added.join('、')}`, 'success', 4800);
      return;
    }
    if (action === 'adjust-terminal-slots') {
      const delta = Number(element.dataset.delta) || 0;
      if (!delta) return;
      const level = classSkillLevel(current, '科技战士');
      if (level < (Number(TERMINAL_MECH.minLevel) || 2)) {
        toast(uiCopy('DY-05', 1, { 解锁等级: Number(TERMINAL_MECH.minLevel) || 2 }), 'error', 5000);
        return;
      }
      const currentCap = equipCapacityFor(current, 'keji');
      const nextCap = Math.max(0, Math.min(99, currentCap + delta));
      if (nextCap === currentCap) return;
      const active = countEquippedSkills(current, 'keji');
      if (nextCap < active) {
        toast(`无法把终端栏位改成 ${nextCap}：当前已装配 ${active} 项预存序列，请先取消多余装配。`, 'error', 5200);
        return;
      }
      current.skillSettings.terminalSlots = nextCap;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`终端允许携带的预存序列栏位已改为 ${nextCap} 个`);
      return;
    }
    if (action === 'set-skill-category') {
      const skill = getSelectedSkill();
      if (!skill || skill.professionCode !== 'yineng') return;
      const target = element.dataset.category === 'exclusive' ? 'exclusive' : 'general';
      if (skillCategoryOf(skill) === target) return;
      const skillName = skill.name.trim() || '未命名技能';
      if (target === 'exclusive') {
        if (classSkillLevel(current, '异能者') < 3) {
          toast('专属灵术是异能者3级起才能原创的专属能力，当前还不能归类为专属灵术。', 'error', 5000);
          return;
        }
        const limit = equipCapacityFor(current, 'yineng', 'exclusive');
        const others = current.skills.filter(s => s !== skill && s.professionCode === 'yineng' && skillCategoryOf(s) === 'exclusive').length;
        if (others >= limit) {
          toast(`专属灵术持有已满（${others} / ${limit}）：不能把「${skillName}」再改为专属灵术。可先删除一项已有专属灵术，或将其改为通用灵术。`, 'error', 5800);
          return;
        }
        skill.skillCategory = 'exclusive';
        skill.equipped = true;
        markChanged();
        renderRoute({ keepScroll: true });
        toast(`已将「${skillName}」归类为专属灵术（原创持有 ${others + 1} / ${limit}）`);
        return;
      }
      const cap = equipCapacityFor(current, 'yineng', 'general');
      const activeGeneral = countEquippedSkills(current, 'yineng', 'general');
      skill.skillCategory = 'general';
      skill.equipped = activeGeneral < cap;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(skill.equipped ? `已将「${skillName}」归类为通用灵术并装配生效` : `已将「${skillName}」归类为通用灵术；通用生效栏位已满（${cap}），保留为未装配，可在列表自行选择`, 'success', skill.equipped ? 3000 : 4800);
      return;
    }
    if (action === 'delete-skill') {
      const skill = getSelectedSkill();
      if (!skill) return;
      const name = skill.name.trim() || '未命名技能';
      const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-DELETE-SKILL-TITLE', '删除这项技能？'), text: uiCopy('CF-03', 0, { 技能名: name }), confirmLabel: uiLabel('UI-CONFIRM-DELETE-SKILL-OK', '删除技能') });
      if (!ok) return;
      current.skills = current.skills.filter(s => s.id !== skill.id);
      ui.selectedSkillId = null;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已删除「${name}」`);
      return;
    }
    if (action === 'toggle-skill-edit') {
      ui.skillEditMode = !ui.skillEditMode;
      if (!ui.skillEditMode) ui.skillFormulaEditorOpen = false;
      refreshSkillDetailOnly();
      if (ui.skillEditMode) {
        requestAnimationFrame(() => {
          const target = $('#skillDetail .skill-title-input:not([readonly])') || $('#skillDetail [data-bind$=".linkageTargets"]') || $('#skillDetail textarea') || $('#skillDetail input');
          if (target) target.focus();
        });
      }
      return;
    }
    if (action === 'toggle-skill-formula-editor') {
      ui.skillFormulaEditorOpen = !ui.skillFormulaEditorOpen;
      refreshSkillDetailOnly();
      return;
    }
    if (action === 'copy-dice-command') {
      const command = element.dataset.command || '';
      if (!command) return;
      const copied = await copyText(command);
      toast(copied ? `已复制骰子指令：${command}` : uiCopy('GEN-02'), copied ? 'success' : 'error', 2800);
      return;
    }
    if (action === 'roll-skill-dice') {
      const key = element.dataset.rollKey || 'calc';
      const expr = element.dataset.rollExpr || '';
      const label = element.dataset.rollLabel || '技能算式';
      if (!DICE_TOOLS.evaluateDiceExpression || !DICE_TOOLS.rollDiceResult) {
        toast('骰子结算模块未加载。', 'error', 3600);
        return;
      }
      const derived = computeCharacter(current);
      const catalog = FORMULA.buildCatalog(current);
      const evaluated = DICE_TOOLS.evaluateDiceExpression(expr, catalog, FORMULA, derived.referenceValues);
      if (!evaluated || !evaluated.ok) {
        toast(`无法掷骰：${(evaluated && evaluated.error) || '算式无法计算'}`, 'error', 3600);
        return;
      }
      const rolled = DICE_TOOLS.rollDiceResult(evaluated);
      ui.lastDiceRoll = { key, label, expr, ...rolled };
      refreshSkillDetailPreservingLinkages();
      return;
    }
    if (action === 'copy-roll-result') {
      const roll = ui.lastDiceRoll;
      if (!roll) return;
      const row = getSelectedRow();
      const skillName = row ? String((row.skill && row.skill.name) || '').trim() || (row.owner ? '未命名法术' : '未命名技能') : '技能';
      const command = roll.command || `.r ${String(roll.display || roll.expr || '').replace(/\s+/g, '')}`;
      const text = `【${skillName} · ${roll.label || '结算'}】${command} = ${fmt(num(roll.total))}`;
      const copied = await copyText(text);
      toast(copied ? '已复制掷骰结果。' : uiCopy('GEN-02'), copied ? 'success' : 'error', 2800);
      return;
    }
    if (action === 'toggle-mute-linkage') {
      const row = getSelectedRow();
      const linkageId = element.dataset.linkageId || '';
      if (!row || !linkageId) return;
      const target = row.skill;
      if (!target) return;
      const list = Array.isArray(target.mutedLinkages) ? target.mutedLinkages.slice() : [];
      const hiding = !list.includes(linkageId);
      const next = hiding ? Array.from(new Set(list.concat(linkageId))).slice(0, 80) : list.filter(id => id !== linkageId);
      if (next.length) target.mutedLinkages = next; else delete target.mutedLinkages;
      markChanged();
      refreshSkillDetailOnly();
      toast(hiding ? '已在此技能隐藏该联动。' : '已恢复显示该联动。', 'success', 2400);
      return;
    }
    if (action === 'toggle-show-muted-linkages') {
      ui.skillShowMutedLinkages = !ui.skillShowMutedLinkages;
      refreshSkillDetailOnly();
      return;
    }
    if (action === 'copy-skill') {
      const row = getSelectedRow();
      if (!row) return;
      const text = row.owner ? `【法术基盘额外法术 · ${row.owner.ownerName}】\n${skillCopyText(row.skill)}` : skillCopyText(row.skill);
      const copied = await copyText(text);
      toast(copied ? '已复制技能内容与个人备注' : uiCopy('GEN-02'), copied ? 'success' : 'error');
      return;
    }

    // Official skill library
    if (action === 'reload-library') {
      await loadOfficialLibrary(true);
      return;
    }
    if (action === 'select-official-skill') {
      ui.librarySelectedId = element.dataset.id || null;
      refreshLibraryListOnly();
      refreshLibraryDetailOnly();
      setMobilePane('library', 'detail', true);
      return;
    }
    if (action === 'set-library-profession') {
      ui.libraryProfession = element.dataset.profession || 'all';
      updateLibraryResults(true);
      return;
    }
    if (action === 'clear-library-search') {
      ui.libraryQuery = '';
      const input = $('#librarySearch');
      if (input) input.value = '';
      const clear = $('#librarySearchClear');
      if (clear) clear.hidden = true;
      updateLibraryResults(true);
      return;
    }
    if (action === 'reset-library-search') {
      resetLibrarySearch();
      return;
    }
    if (action === 'adopt-official-skill') {
      await adoptOfficialSkill(element.dataset.id);
      return;
    }

    // Official item library
    if (action === 'reload-items') {
      await loadOfficialItemLibrary(true);
      return;
    }
    if (action === 'select-official-item') {
      ui.itemSelectedId = element.dataset.id || null;
      refreshItemListOnly();
      refreshItemDetailOnly();
      setMobilePane('items', 'detail', true);
      return;
    }
    if (action === 'set-item-sheet') {
      ui.itemSheet = element.dataset.sheet || 'all';
      updateItemResults(true);
      return;
    }
    if (action === 'set-item-price-status') {
      ui.itemPriceFilter = element.dataset.status || 'all';
      updateItemResults(true);
      return;
    }
    if (action === 'clear-item-search') {
      ui.itemQuery = '';
      const input = $('#itemSearch');
      if (input) input.value = '';
      const clear = $('#itemSearchClear');
      if (clear) clear.hidden = true;
      updateItemResults(true);
      return;
    }
    if (action === 'reset-item-search') {
      resetItemSearch();
      return;
    }
    if (action === 'adopt-official-item') {
      await adoptOfficialItem(element.dataset.id, element.dataset.location || 'backpack');
      return;
    }

    // Attributes
    if (action === 'choose-talent-growth') {
      const status = pendingTalentGrowth(current);
      if (!status || !status.nextLevel) return;
      const attr = element.dataset.attr || '';
      if (!status.options.includes(attr)) return;
      const level = status.nextLevel;
      current.talentGrowth.choices = current.talentGrowth.choices.filter(entry => entry.level !== level);
      current.talentGrowth.choices.push({ level, attr });
      reconcileTalentGrowth(current);
      reconcileKnowledgeGrowth(current);
      markChanged();
      renderRoute({ keepScroll: true });
      const remaining = pendingTalentGrowth(current);
      toast(`Lv.${level} 升级自选天赋已选择「${ATTR_LABEL[attr]}」额外 +${fmt(status.amount)}` + (remaining ? `，还剩 ${remaining.pending} 次自选待确认` : '，本次升级天赋提升已全部完成'), 'success', remaining ? 4400 : 3000);
      return;
    }
    if (action === 'toggle-boost-attr') {
      const boost = pendingAttrBoost(current);
      if (!boost || boost.blockedByTalentChoice) return;
      const attr = element.dataset.attr || '';
      if (!ATTR_BY_KEY[attr]) return;
      const selected = Array.from(new Set(Array.isArray(ui.boostSelectedAttrs) ? ui.boostSelectedAttrs : [])).filter(key => ATTR_BY_KEY[key]);
      const existing = selected.indexOf(attr);
      if (existing >= 0) selected.splice(existing, 1);
      else if (selected.length < 2) selected.push(attr);
      ui.boostSelectedAttrs = selected.slice(0, 2);
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'confirm-attr-boost') {
      const boost = pendingAttrBoost(current);
      if (!boost || boost.blockedByTalentChoice) {
        toast('当前属性提升尚不可确认，请先完成前置的升级自选天赋。', 'error', 3600);
        return;
      }
      const attrs = Array.from(new Set(Array.isArray(ui.boostSelectedAttrs) ? ui.boostSelectedAttrs : [])).filter(key => ATTR_BY_KEY[key]);
      if (attrs.length !== 2) {
        toast('请先选择 2 项不同属性，再确认属性提升。', 'error', 3200);
        return;
      }
      const result = chooseAttrBoost(current, attrs);
      if (!result.ok) {
        toast('属性提升尚未应用，请重新选择 2 项不同属性。', 'error', 3600);
        return;
      }
      ui.boostSelectedAttrs = [];
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`Lv.${result.level} 属性提升已应用：${result.attrs.map(key => ATTR_LABEL[key]).join('、')}，额外天赋各 +${fmt(result.bonus)}。`, 'success', 3800);
      return;
    }
    if (action === 'choose-farewell') {
      const pending = pendingFarewell(current);
      if (!pending || pending.blockedByEarlier) return;
      const attr = element.dataset.attr || '';
      if (!ATTR_BY_KEY[attr]) return;
      const result = chooseFarewell(current, attr);
      if (!result.ok) {
        toast('无法选择超凡属性，请检查当前等级。', 'error', 3600);
        return;
      }
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已选择${ATTR_LABEL[attr]}作为超凡属性：额外 +${fmt(FAREWELL_BONUS)}，此后相关检定改用 D100。`, 'success', 3800);
      return;
    }
    if (action === 'set-transcendent-attr') {
      const key = element.dataset.key || '';
      if (!ATTR_BY_KEY[key]) return;
      if (parseLevel(current.profile.level) < 5) {
        toast('达到 5 级后才能选择超凡属性。', 'error', 3600);
        return;
      }
      const tracking = trackingOf(current);
      if (tracking.farewell && tracking.farewell.attr === key) {
        toast(`「${ATTR_LABEL[key]}」当前已是超凡属性（D100）。`, 'success', 2800);
        return;
      }
      const result = chooseFarewell(current, key);
      if (!result.ok) {
        toast('无法设置超凡属性，请检查当前等级。', 'error', 3600);
        return;
      }
      markChanged();
      renderRoute({ keepScroll: true });
      renderAttrDialog();
      toast(`已将「${ATTR_LABEL[key]}」设为超凡属性（D100），额外 +${fmt(FAREWELL_BONUS)}。`, 'success', 3600);
      return;
    }
    if (action === 'adjust-vital-current') {
      const rawKind = element.dataset.kind;
      const kind = rawKind === 'sp' ? 'sp' : rawKind === 'intelligence' ? 'intelligence' : rawKind === 'qi' ? 'qi' : 'hp';
      const delta = Number(element.dataset.delta) || 0;
      if (!delta) return;
      const vital = computeCharacter(current)[kind];
      if (!vital || ((kind === 'intelligence' || kind === 'qi') && !vital.enabled)) return;
      const ceiling = vital.total ?? vital.max;
      const next = Math.min(ceiling, Math.max(0, vital.current + delta));
      if (Math.abs(next - vital.current) < 1e-9) return;
      applyVitalCurrent(kind, next);
      return;
    }
    if (action === 'set-vital-full') {
      const rawKind = element.dataset.kind;
      const kind = rawKind === 'sp' ? 'sp' : rawKind === 'intelligence' ? 'intelligence' : rawKind === 'qi' ? 'qi' : 'hp';
      applyVitalCurrent(kind, null, { full: true });
      return;
    }
    if (action === 'recover-qi-one') {
      const d = computeCharacter(current);
      const v = d.qi;
      if (!v || !v.enabled) {
        toast('武者 3 级起才启用【气】。', 'error', 3600);
        return;
      }
      if (v.current >= v.max - 1e-9) {
        toast('当前气已满，无需调息恢复。');
        return;
      }
      const next = Math.min(v.max, round(v.current + 1));
      applyVitalCurrent('qi', next >= v.max - 1e-9 ? null : next);
      toast(`调息恢复 1 点气：当前气 ${fmt(next)} / ${fmt(v.max)}。`, 'success', 2600);
      return;
    }
    if (action === 'rest-intelligence-short' || action === 'rest-intelligence-long') {
      const d = computeCharacter(current);
      const v = d.intelligence;
      if (!v.enabled) {
        toast('2级起魔法师才通过文明施法将智力作为可消耗数值。', 'error', 4200);
        return;
      }
      if (v.spent <= 0) {
        toast('当前智力已经是满值，无需休息恢复。');
        return;
      }
      if (action === 'rest-intelligence-long') {
        applyVitalCurrent('intelligence', null, { full: true });
        toast(`长休：智力已回满（${fmt(v.max)} / ${fmt(v.max)}）。`);
        return;
      }
      const next = MAGIC_TOOLS.recoverConsumedHalf(v.current, v.max);
      applyVitalCurrent('intelligence', next >= v.max - 1e-9 ? null : next);
      toast(`短休：恢复了已消耗 ${fmt(v.spent)} 点智力的一半，当前智力 ${fmt(next)} / ${fmt(v.max)}。`);
      return;
    }
    if (action === 'select-attr') {
      ui.selectedAttr = element.dataset.key || 'strength';
      openAttrDialog(ui.selectedAttr);
      return;
    }
    if (action === 'add-attr-item') {
      const key = element.dataset.key;
      const kind = element.dataset.kind;
      const attr = current.attributes[key];
      if (!attr) return;
      const listName = kind === 'talent' ? 'talentItems' : 'extraItems';
      attr[listName].push({ id: uid(kind === 'talent' ? 'talent' : 'attr'), name: kind === 'talent' ? '天赋提升' : '属性调整', value: 0 });
      ui.formulaDrafts = {};
      markChanged();
      const focusBind = `attributes.${key}.${listName}.${attr[listName].length - 1}.value`;
      if (ui.attrEditor === key) {
        renderRoute({ keepScroll: true });
        renderAttrDialog();
        requestAnimationFrame(() => focusSoon(focusBind, true));
      } else renderRoute({ keepScroll: true, focusBind });
      return;
    }
    if (action === 'remove-attr-item') {
      const key = element.dataset.key;
      const kind = element.dataset.kind;
      const listName = kind === 'talent' ? 'talentItems' : 'extraItems';
      const list = current.attributes[key] ? current.attributes[key][listName] : [];
      const index = list.findIndex(item => item.id === element.dataset.id);
      if (index < 0 || list[index].fixed || list[index].auto === true) return;
      list.splice(index, 1);
      ui.formulaDrafts = {};
      markChanged();
      if (ui.attrEditor === key) { renderRoute({ keepScroll: true }); renderAttrDialog(); }
      else renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'add-extra-vital' || action === 'remove-extra-vital') {
      const kind = element.dataset.kind;
      const list = kind === 'hp' ? current.extraHp : current.extraSp;
      const path = kind === 'hp' ? 'extraHp' : 'extraSp';
      if (action === 'add-extra-vital') {
        list.push({ id: uid('extra'), name: '', value: 0 });
        markChanged();
        renderRoute({ keepScroll: true, focusBind: `${path}.${list.length - 1}.name` });
      } else {
        const index = list.findIndex(item => item.id === element.dataset.id);
        if (index >= 0) {
          list.splice(index, 1);
          markChanged();
          renderRoute({ keepScroll: true });
        }
      }
      return;
    }

    // Stat-source modal
    if (action === 'open-stat') {
      openStatDialog(element.dataset.kind, element.dataset.key);
      return;
    }
    if (action === 'add-stat-item') {
      const info = getStatEditorInfo();
      if (!info) return;
      info.items.push({ id: uid('stat'), name: '', value: 0 });
      ui.formulaDrafts = {};
      markChanged();
      renderRoute({ keepScroll: true });
      renderStatDialog();
      focusSoon(`${info.path}.${info.items.length - 1}.name`, true);
      return;
    }
    if (action === 'remove-stat-item') {
      const info = getStatEditorInfo();
      if (!info) return;
      const index = Number(element.dataset.index);
      if (Number.isInteger(index) && index >= 0 && index < info.items.length && info.items[index].auto !== true) {
        info.items.splice(index, 1);
        ui.formulaDrafts = {};
        markChanged();
        renderRoute({ keepScroll: true });
        renderStatDialog();
      }
      return;
    }

    // Resource ledger modal
    if (action === 'open-ledger') {
      openLedgerDialog(element.dataset.resource);
      return;
    }
    if (action === 'add-ledger-entry' || action === 'remove-ledger-entry') {
      const resource = getEditorResource();
      if (!resource) return;
      const resourceIndex = RESOURCE_DEFS.findIndex(def => def.id === resource.id);
      if (action === 'add-ledger-entry') {
        resource.entries.push({ id: uid('entry'), label: '', amount: 0 });
        markChanged();
        renderRoute({ keepScroll: true });
        renderLedgerDialog();
        focusSoon(`resources.${resourceIndex}.entries.${resource.entries.length - 1}.label`, true);
      } else {
        const index = Number(element.dataset.index);
        if (Number.isInteger(index) && index >= 0 && index < resource.entries.length) {
          resource.entries.splice(index, 1);
          markChanged();
          renderRoute({ keepScroll: true });
          renderLedgerDialog();
        }
      }
      return;
    }

    // Journal
    if (action === 'add-journal') {
      current.journal.push({ id: uid('journal'), event: '', gain: '' });
      markChanged();
      renderRoute({ keepScroll: true, focusBind: `journal.${current.journal.length - 1}.event` });
      return;
    }
    if (action === 'remove-journal') {
      const index = current.journal.findIndex(j => j.id === element.dataset.id);
      if (index < 0) return;
      const entry = current.journal[index];
      if (entry.event.trim() || entry.gain.trim()) {
        const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-REMOVE-JOURNAL-TITLE', '移除这条冒险记录？'), text: uiCopy('CF-04'), confirmLabel: uiLabel('UI-CONFIRM-REMOVE-JOURNAL-OK', '移除记录') });
        if (!ok) return;
      }
      current.journal.splice(index, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }

    // Knowledge
    if (action === 'add-knowledge') {
      current.knowledge.push({ id: uid('knowledge'), name: '', level: '', proficiency: 0 });
      markChanged();
      if (activeRoute === 'attributes') {
        renderRoute({ keepScroll: true, focusBind: `knowledge.${current.knowledge.length - 1}.name` });
      } else {
        ui.pendingScrollTarget = 'knowledge';
        go('attributes', { focusBind: `knowledge.${current.knowledge.length - 1}.name` });
      }
      return;
    }
    if (action === 'remove-knowledge') {
      const index = current.knowledge.findIndex(k => k.id === element.dataset.id);
      if (index < 0) return;
      current.knowledge.splice(index, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'set-origin-knowledge-mode') {
      const rule = originRuleForCurrent();
      const mode = String(element.dataset.mode || '');
      if (!rule || !rule.levelModes.includes(mode)) return;
      ui.originKnowledgeMode = mode;
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'pick-origin-knowledge') {
      const rule = originRuleForCurrent();
      const name = String(element.dataset.name || '').trim();
      if (!rule || !name) return;
      const defaultEntry = rule.defaults.find(item => item.name === name);
      const isChoice = rule.choices.includes(name);
      if (!defaultEntry && !isChoice) return;
      const modeToUse = defaultEntry ? formatKnowledgeLevel(defaultEntry.level) : selectedOriginKnowledgeMode(rule);
      const result = upsertKnowledgeWithMode(current, name, modeToUse, { maxLevel: rule.maxLevel });
      if (result.ok) {
        markChanged();
        renderRoute({ keepScroll: true });
        toast(result.action === 'added' ? `已加入故乡初始知识「${name}」${result.level}` : `已将「${name}」更新为 ${result.level}`, 'success', 2800);
      } else if (result.reason === 'max_level') {
        toast(`「${name}」已达 ${formatKnowledgeLevel(rule.maxLevel)} 上限，不能继续提升。`, 'error', 3400);
      } else if (result.reason === 'already_mastered') {
        toast(`「${name}」已掌握（${result.level}）。`, 'success', 2400);
      }
      return;
    }
    if (action === 'apply-origin-default-knowledge') {
      const rule = originRuleForCurrent();
      if (!rule || !rule.defaults.length) return;
      let changedCount = 0;
      for (const item of rule.defaults) {
        const result = upsertKnowledgeWithMode(current, item.name, formatKnowledgeLevel(item.level), { maxLevel: rule.maxLevel });
        if (result.ok && (result.action === 'added' || result.action === 'updated')) changedCount += 1;
      }
      if (changedCount) {
        markChanged();
        renderRoute({ keepScroll: true });
        toast(`已加入或补齐 ${changedCount} 项故乡默认初始知识。`, 'success', 3000);
      } else {
        toast('默认初始知识已全部加入。', 'success', 2400);
      }
      return;
    }
    if (action === 'add-origin-custom-knowledge') {
      const rule = originRuleForCurrent();
      if (!rule || !rule.allowCustom) return;
      const input = $('#originCustomKnowledgeInput');
      const name = String(input ? input.value : '').trim();
      if (!name) { toast('请输入要加入的知识名称。', 'error', 2800); return; }
      const mode = selectedOriginKnowledgeMode(rule);
      const result = upsertKnowledgeWithMode(current, name, mode, { maxLevel: rule.maxLevel });
      if (!result.ok) {
        if (result.reason === 'max_level') toast(`「${name}」已达 ${formatKnowledgeLevel(rule.maxLevel)} 上限，不能继续提升。`, 'error', 3400);
        else if (result.reason === 'already_mastered') toast(`「${name}」已掌握（${result.level}）。`, 'success', 2400);
        return;
      }
      markChanged();
      renderRoute({ keepScroll: true });
      toast(result.action === 'added' ? `已加入故乡初始知识「${name}」${result.level}` : `已将「${name}」更新为 ${result.level}`, 'success', 2800);
      requestAnimationFrame(() => { const next = $('#originCustomKnowledgeInput'); if (next) next.focus(); });
      return;
    }
    if (action === 'dismiss-origin-knowledge-picker') {
      reconcileKnowledgeGrowth(current);
      const state = readKnowledgeGrowth(current) || { cls: String(current.profile && current.profile.cls || ''), baseLevel: Math.max(1, growthLevelOf(current.profile && current.profile.level)), applied: [] };
      state.originDone = true;
      state.originName = String(current.profile && current.profile.origin || '').trim();
      writeKnowledgeGrowth(current, state);
      markChanged();
      renderRoute({ keepScroll: true });
      toast('已收起建卡初始知识选择，后续仍可从参考栏重新展开。', 'success', 2600);
      return;
    }
    if (action === 'reopen-origin-knowledge-picker') {
      reconcileKnowledgeGrowth(current);
      const state = readKnowledgeGrowth(current) || { cls: String(current.profile && current.profile.cls || ''), baseLevel: Math.max(1, growthLevelOf(current.profile && current.profile.level)), applied: [] };
      state.originDone = false;
      writeKnowledgeGrowth(current, state);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'skip-knowledge-growth') {
      const status = pendingKnowledgeGrowth(current);
      if (!status) return;
      const state = readKnowledgeGrowth(current);
      if (!state) return;
      state.applied = (Array.isArray(state.applied) ? state.applied : []).filter(entry => entry.level !== status.nextLevel);
      state.applied.push({ level: status.nextLevel, summary: '已手动记录（跳过本级）' });
      state.applied.sort((a, b) => a.level - b.level);
      if (state.draft && Number(state.draft.level) === status.nextLevel) delete state.draft;
      writeKnowledgeGrowth(current, state);
      markChanged();
      renderRoute({ keepScroll: true });
      const remaining = pendingKnowledgeGrowth(current);
      toast(`已跳过 Lv.${status.nextLevel} 职业学识增长（已手动记录）${remaining ? `；还剩 ${remaining.pending} 级待选择` : ''}`, 'success', 3200);
      return;
    }
    if (action === 'choose-knowledge-growth') {
      const status = pendingKnowledgeGrowth(current);
      if (!status) return;
      const rule = status.rule;
      const cls = CLASS_BY_NAME[status.cls] || null;
      if (!cls || !rule) return;
      const name = String(element.dataset.name || '').trim();
      if (!name) return;
      const profGain = Number(rule.profGain) || 0;
      const state = readKnowledgeGrowth(current);
      if (!state) return;
      if (rule.mode === 'super') {
        const draft = ensureKnowledgeGrowthDraft(state, status.nextLevel);
        const activeStep = !draft.step1Done ? 1 : (!draft.step2Done ? 2 : 3);
        const requestedStep = Number(element.dataset.step) || activeStep;
        if (requestedStep !== activeStep) return;
        if (activeStep === 1) {
          const ownList = Array.isArray(cls.knowledge) ? cls.knowledge : [];
          if (!ownList.includes(name)) return;
          if (!findKnowledgeEntry(current, name)) current.knowledge.push({ id: uid('knowledge'), name, level: 'Lv.1', proficiency: 0 });
          const result = addKnowledgeProficiency(current, name, profGain);
          draft.step1Done = true;
          draft.step1Name = name;
          state.draft = draft;
          writeKnowledgeGrowth(current, state);
          markChanged();
          renderRoute({ keepScroll: true });
          toast(`超级使用者第 1 步完成：${knowledgeProficiencyToast(name, result, profGain)}`, 'success', 3400);
          return;
        }
        if (activeStep === 2) {
          const otherNames = REF.classes
            .filter(item => item && item.name && item.name !== status.cls && Array.isArray(item.knowledge))
            .flatMap(item => item.knowledge);
          if (!otherNames.includes(name)) return;
          if (!findKnowledgeEntry(current, name)) current.knowledge.push({ id: uid('knowledge'), name, level: 'Lv.1', proficiency: 0 });
          const result = addKnowledgeProficiency(current, name, profGain);
          draft.step2Done = true;
          draft.step2Name = name;
          state.draft = draft;
          writeKnowledgeGrowth(current, state);
          markChanged();
          renderRoute({ keepScroll: true });
          toast(`超级使用者第 2 步完成：${knowledgeProficiencyToast(name, result, profGain)}`, 'success', 3400);
          return;
        }
        const allNames = REF.classes
          .filter(item => item && item.name && Array.isArray(item.knowledge))
          .flatMap(item => item.knowledge);
        if (!allNames.includes(name)) return;
        if (findKnowledgeEntry(current, name)) {
          toast(`「${name}」已掌握，请选择尚未掌握的战职知识。`, 'error', 3000);
          return;
        }
        current.knowledge.push({ id: uid('knowledge'), name, level: 'Lv.1', proficiency: 0 });
        draft.step3Done = true;
        draft.step3Name = name;
        const summary = `本职「${draft.step1Name}」+${fmt(profGain)} 熟练度；他职「${draft.step2Name}」+${fmt(profGain)} 熟练度；新学「${name}」Lv.1`;
        state.applied = (Array.isArray(state.applied) ? state.applied : []).filter(entry => entry.level !== status.nextLevel);
        state.applied.push({ level: status.nextLevel, summary });
        state.applied.sort((a, b) => a.level - b.level);
        delete state.draft;
        writeKnowledgeGrowth(current, state);
        markChanged();
        renderRoute({ keepScroll: true });
        const remaining = pendingKnowledgeGrowth(current);
        toast(`Lv.${status.nextLevel} 职业学识增长已完成！${remaining ? `还剩 ${remaining.pending} 级待选择` : '全部完成'}`, 'success', 4200);
        return;
      }
      const ownList = Array.isArray(cls.knowledge) ? cls.knowledge : [];
      if (!ownList.includes(name)) return;
      const result = addKnowledgeProficiency(current, name, profGain);
      let summary;
      if (result.learned) summary = `习得「${name}」Lv.1`;
      else if (result.leveledUp) summary = `「${name}」+${fmt(profGain)} 熟练度，提升至 ${formatKnowledgeLevel(result.newLevel)}（剩余 ${fmt(result.proficiency)}）`;
      else summary = `「${name}」+${fmt(profGain)} 熟练度（当前 ${fmt(result.proficiency)}）`;
      state.applied = (Array.isArray(state.applied) ? state.applied : []).filter(entry => entry.level !== status.nextLevel);
      state.applied.push({ level: status.nextLevel, summary });
      state.applied.sort((a, b) => a.level - b.level);
      if (state.draft && Number(state.draft.level) === status.nextLevel) delete state.draft;
      writeKnowledgeGrowth(current, state);
      markChanged();
      renderRoute({ keepScroll: true });
      const remaining = pendingKnowledgeGrowth(current);
      toast(`Lv.${status.nextLevel} 职业学识增长已完成：${summary}${remaining ? `；还剩 ${remaining.pending} 级待选择` : '；全部完成'}`, 'success', remaining ? 4400 : 3600);
      return;
    }

    // Traits
    if (action === 'add-custom-trait') {
      const trait = { id: uid('trait'), name: '', effect: '', note: '' };
      current.customTraits.push(trait);
      markChanged();
      renderRoute({ keepScroll: true, focusBind: `customTraits.${current.customTraits.length - 1}.name` });
      return;
    }
    if (action === 'add-origin-feature') {
      const feature = ORIGIN_FEATURE_BY_ID[element.dataset.featureId];
      if (!feature) return;
      if (current.customTraits.some(t => t.refId === feature.id)) { toast('这项故乡特性已经收录过了'); return; }
      current.customTraits.push({ id: uid('trait'), name: feature.name, effect: feature.effect, note: '', refId: feature.id });
      markChanged();
      renderRoute({ keepScroll: true });
      toast(uiCopyLine('TR-05', 4, { 特性名: feature.name }));
      return;
    }
    if (action === 'remove-custom-trait') {
      const index = current.customTraits.findIndex(t => t.id === element.dataset.id);
      if (index < 0) return;
      const trait = current.customTraits[index];
      if (trait.name.trim() || trait.effect.trim() || trait.note.trim()) {
        const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-REMOVE-TRAIT-TITLE', '移除这项自选特性？'), text: uiCopy('CF-05', 0, { 特性名: trait.name.trim() || '未命名特性' }), confirmLabel: uiLabel('UI-CONFIRM-REMOVE-TRAIT-OK', '移除特性') });
        if (!ok) return;
      }
      current.customTraits.splice(index, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }

    // Starter gear & class-core carried gear
    if (action === 'switch-inventory-tab') {
      const tab = element.dataset.tab;
      if (tab === 'backpack' || tab === 'warehouse' || tab === 'ledger') {
        ui.inventoryTab = tab;
        renderRoute({ keepScroll: true });
      }
      return;
    }
    if (action === 'reveal-custom-resource') {
      if (!Array.isArray(ui.revealedCustomResources)) ui.revealedCustomResources = [];
      const next = (Array.isArray(current.resources) ? current.resources : []).find(resource => {
        const def = resourceDefFor(resource);
        return def.custom && !isCustomResourceActive(resource, def);
      });
      if (!next) { toast('自定义资源已全部展开'); return; }
      if (!ui.revealedCustomResources.includes(next.id)) ui.revealedCustomResources.push(next.id);
      const idx = RESOURCE_DEFS.findIndex(def => def.id === next.id);
      renderRoute({ keepScroll: true, focusSelector: `[data-bind="resources.${idx}.name"]` });
      return;
    }
    if (action === 'toggle-starter-gear') {
      if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
      if (current.starterGear.dismissed) {
        current.starterGear.dismissed = false;
        ui.starterGearExpanded = true;
        markChanged();
        renderRoute({ keepScroll: true });
        requestAnimationFrame(() => $('#starterGearPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
        toast('已展开初始物品提醒');
      } else {
        ui.starterGearExpanded = !ui.starterGearExpanded;
        renderRoute({ keepScroll: true });
        if (ui.starterGearExpanded) {
          requestAnimationFrame(() => $('#starterGearPanel')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
          toast('已展开初始物品提醒');
        }
      }
      return;
    }
    if (action === 'expand-starter-gear') {
      if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
      if (current.starterGear.dismissed) current.starterGear.dismissed = false;
      ui.starterGearExpanded = true;
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'collapse-starter-gear') {
      ui.starterGearExpanded = false;
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'dismiss-starter-gear') {
      if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
      current.starterGear.dismissed = true;
      ui.starterGearExpanded = false;
      markChanged();
      renderRoute({ keepScroll: true });
      toast('已收起初始物品提醒，可随时从页头重新打开');
      return;
    }
    if (action === 'switch-starter-tab') {
      const name = element.dataset.class || '武者';
      if (starterClassNames().includes(name)) ui.starterClassTab = name;
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'claim-starter-group') {
      const found = findStarterGroup(element.dataset.groupId || '');
      if (!found) return;
      if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
      const claimedIds = Array.isArray(current.starterGear.claimedIds) ? current.starterGear.claimedIds : [];
      if (claimedIds.includes(found.group.id)) { toast('这组初始物品已经领取过了'); return; }
      const items = Array.isArray(found.group.items) ? found.group.items : [];
      if (!items.length) return;
      items.forEach(preset => {
        const normalized = ITEM_TOOLS.normalizeInventoryItem({ ...preset, id: uid('item') }, uid);
        current.inventory.backpack.push(normalized);
      });
      claimedIds.push(found.group.id);
      current.starterGear.claimedIds = claimedIds;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已将「${found.group.label || '初始物品'}」共 ${items.length} 件预设物品放入背包`);
      return;
    }
    if (action === 'claim-origin-starter') {
      const entry = originStarterEntries().find(candidate => candidate.key === element.dataset.originItemId);
      if (!entry) return;
      if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
      const claimedIds = Array.isArray(current.starterGear.claimedIds) ? current.starterGear.claimedIds : [];
      if (claimedIds.includes(entry.key)) { toast('这份特性物品已经放入过背包了'); return; }
      const normalized = ITEM_TOOLS.normalizeInventoryItem({ ...entry.item, id: uid('item') }, uid);
      current.inventory.backpack.push(normalized);
      claimedIds.push(entry.key);
      current.starterGear.claimedIds = claimedIds;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已将「${entry.label}」放入背包`);
      return;
    }
    if (action === 'toggle-starter-claimed') {
      if (!current.starterGear) current.starterGear = ITEM_TOOLS.normalizeStarterGear(null);
      const claimedIds = Array.isArray(current.starterGear.claimedIds) ? current.starterGear.claimedIds : [];
      const key = element.dataset.groupId || element.dataset.originItemId || '';
      if (!key) return;
      const idx = claimedIds.indexOf(key);
      if (idx >= 0) claimedIds.splice(idx, 1); else claimedIds.push(key);
      current.starterGear.claimedIds = claimedIds;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(idx >= 0 ? '已取消领取标记' : '已标记为已领');
      return;
    }
    if (action === 'edit-marker') {
      openMarkerEditDialog(element.dataset.id || '');
      return;
    }
    if (action === 'add-terminal-accessory') {
      if (!current.classGear) current.classGear = ITEM_TOOLS.defaultClassGear();
      if (!current.classGear.terminal) current.classGear.terminal = { name: '', quality: '', summary: '', features: '', notes: '', accessories: [] };
      if (!Array.isArray(current.classGear.terminal.accessories)) current.classGear.terminal.accessories = [];
      current.classGear.terminal.accessories.push({ id: uid('accessory'), name: '', quality: '', type: '', effect: '', equipped: true, notes: '' });
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'remove-terminal-accessory') {
      const accessories = current.classGear && current.classGear.terminal && Array.isArray(current.classGear.terminal.accessories) ? current.classGear.terminal.accessories : [];
      const idx = accessories.findIndex(acc => acc.id === element.dataset.id);
      if (idx < 0) return;
      const name = String(accessories[idx].name || '').trim() || '未命名终端配件';
      const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-REMOVE-TERMINAL-TITLE', '删除这个终端配件？'), text: `将删除「${name}」。`, confirmLabel: uiLabel('UI-CONFIRM-REMOVE-TERMINAL-OK', '删除配件') });
      if (!ok) return;
      accessories.splice(idx, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`已删除终端配件「${name}」`);
      return;
    }
    if (action === 'adjust-spirit-fragments') {
      const delta = Number(element.dataset.delta) || 0;
      if (!delta) return;
      if (!current.classGear) current.classGear = ITEM_TOOLS.defaultClassGear();
      if (!current.classGear.spiritCylinder) current.classGear.spiritCylinder = { name: '', quality: '', currentFragments: 0, notes: '' };
      const cap = spiritCylinderCapacity(current);
      const before = num(current.classGear.spiritCylinder.currentFragments);
      const next = Math.max(0, Math.min(cap, round(before + delta)));
      if (next === before) return;
      current.classGear.spiritCylinder.currentFragments = next;
      markChanged();
      renderRoute({ keepScroll: true });
      toast(`铸灵筒碎灵数已调整为 ${fmt(next)} / ${fmt(cap)}`);
      return;
    }
    if (action === 'add-class-gear-field') {
      const target = element.dataset.target === 'powerArmor' ? 'powerArmor' : 'soulVessel';
      if (!current.classGear) current.classGear = ITEM_TOOLS.defaultClassGear();
      if (!current.classGear[target]) current.classGear[target] = target === 'powerArmor'
        ? { name: '', quality: '', prototype: '', armorBonus: '', boostedSkills: '', appearance: '', notes: '', fields: [] }
        : { name: '', quality: '', prototype: '', form: '', durability: '', effect: '', ruleAbility: '', notes: '', fields: [] };
      if (!Array.isArray(current.classGear[target].fields)) current.classGear[target].fields = [];
      current.classGear[target].fields.push({ key: '', value: '' });
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'remove-class-gear-field') {
      const target = element.dataset.target === 'powerArmor' ? 'powerArmor' : 'soulVessel';
      const fields = current.classGear && current.classGear[target] && Array.isArray(current.classGear[target].fields) ? current.classGear[target].fields : [];
      const idx = Number(element.dataset.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= fields.length) return;
      fields.splice(idx, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'move-class-gear-field') {
      const target = element.dataset.target === 'powerArmor' ? 'powerArmor' : 'soulVessel';
      const fields = current.classGear && current.classGear[target] && Array.isArray(current.classGear[target].fields) ? current.classGear[target].fields : [];
      const idx = Number(element.dataset.index);
      const dir = Number(element.dataset.dir) || 0;
      const other = idx + dir;
      if (!dir || !Number.isInteger(idx) || idx < 0 || idx >= fields.length || other < 0 || other >= fields.length) return;
      const tmp = fields[idx];
      fields[idx] = fields[other];
      fields[other] = tmp;
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }

    // Inventory, item dialog & custom formats
    if (action === 'add-inventory-item') {
      const kind = element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack';
      if (!Array.isArray(current.inventory[kind])) current.inventory[kind] = [];
      const item = ITEM_TOOLS.createBlankInventoryItem(uid);
      current.inventory[kind].push(item);
      markChanged();
      renderRoute({ keepScroll: true });
      openItemDialog(kind, item.id);
      return;
    }
    if (action === 'toggle-inventory-item') {
      const id = String(element.dataset.id || '').trim();
      if (!id) return;
      if (!ui.openInventoryItems || typeof ui.openInventoryItems !== 'object') ui.openInventoryItems = {};
      const next = !ui.openInventoryItems[id];
      if (next) ui.openInventoryItems[id] = true;
      else delete ui.openInventoryItems[id];
      const card = element.closest('.item-summary-card');
      if (card) {
        card.classList.toggle('is-open', next);
        const toggle = card.querySelector('.item-card-toggle');
        if (toggle) {
          toggle.setAttribute('aria-expanded', String(next));
          toggle.title = next ? '点击收起物品详情' : '点击展开物品详情';
        }
        const preview = card.querySelector('.item-card-preview');
        if (preview) preview.hidden = next;
        const body = card.querySelector('.item-card-body');
        if (body) body.hidden = !next;
      }
      return;
    }
    if (action === 'edit-inventory-item') {
      openItemDialog(element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack', element.dataset.id || '');
      return;
    }
    if (action === 'open-format-manager') {
      openFormatManagerDialog();
      return;
    }
    if (action === 'open-item-parse') {
      const mode = element.dataset.mode === 'apply' ? 'apply' : 'create';
      openItemParseDialog({
        mode,
        kind: element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack',
        id: element.dataset.id || null,
        formatChoice: element.dataset.format || '',
      });
      return;
    }
    if (action === 'parse-item-raw') {
      parseItemRaw();
      return;
    }
    if (action === 'confirm-item-parse') {
      confirmItemParse();
      return;
    }
    if (action === 'cancel-item-parse') {
      cancelItemParse();
      return;
    }
    if (action === 'remove-parse-column') {
      removeParseColumn(element.dataset.column || '');
      return;
    }
    if (action === 'change-item-format') {
      applyItemFormatChange(element.value);
      return;
    }
    if (action === 'adjust-item-qty') {
      adjustItemQuantity(element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack', element.dataset.id || '', Number(element.dataset.delta) || 0);
      return;
    }
    if (action === 'move-inventory-item') {
      moveInventoryItem(element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack', element.dataset.id || '');
      return;
    }
    if (action === 'remove-inventory-item') {
      const kind = element.dataset.kind === 'warehouse' ? 'warehouse' : 'backpack';
      const ref = getInventoryItemRef(kind, element.dataset.id || '');
      if (!ref) return;
      const itemName = String(ref.item.name || '').trim() || '未命名物品';
      if (ITEM_TOOLS.itemHasAnyContent(ref.item)) {
        const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-REMOVE-ITEM-TITLE', '移除这件物品？'), text: uiCopy('CF-06', 0, { 物品名: itemName, 背包或仓库: kind === 'backpack' ? '背包' : '仓库' }), confirmLabel: uiLabel('UI-CONFIRM-REMOVE-ITEM-OK', '移除物品') });
        if (!ok) return;
      }
      ref.list.splice(ref.index, 1);
      if (ui.itemEditor && ui.itemEditor.mode === 'item' && ui.itemEditor.kind === kind && ui.itemEditor.id === ref.item.id) {
        ui.itemEditor = null;
        const dialog = $('#itemDialog');
        if (dialog && dialog.open) dialog.close('dismiss');
      }
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }
    if (action === 'add-item-column' || action === 'quick-add-item-column') {
      const state = ui.itemEditor;
      const ref = state && state.mode === 'item' ? getInventoryItemRef(state.kind, state.id) : null;
      if (!ref) return;
      const input = action === 'add-item-column' ? $('#itemNewColumnName') : null;
      const rawName = action === 'add-item-column' ? (input ? input.value : '') : (element.dataset.column || '');
      const result = addItemColumn(ref.item, rawName);
      if (!result.ok) {
        const messages = {
          empty: '请先填写要添加的栏目名。',
          duplicate: `已经存在「${result.column || rawName}」栏目了。`,
          limit: `每件物品最多 ${ITEM_MAX_COLUMNS} 个栏目。`,
          name: '名称是固定栏，不需要重复添加。',
        };
        toast(messages[result.reason] || '添加栏目失败。', 'error', 3600);
        if (input) input.focus();
        return;
      }
      markChanged();
      renderRoute({ keepScroll: true });
      renderItemDialog();
      toast(`已添加「${result.column}」栏目`, 'success', 2400);
      requestAnimationFrame(() => {
        const row = $$('#itemDialog .item-dyn-row').find(node => node.dataset.itemColumnRow === result.column);
        const field = row ? row.querySelector('[data-col-field="value"], [data-col-field="quantity"]') : null;
        if (field) field.focus();
      });
      return;
    }
    if (action === 'remove-item-column') {
      const state = ui.itemEditor;
      const ref = state && state.mode === 'item' ? getInventoryItemRef(state.kind, state.id) : null;
      if (!ref) return;
      const idx = Number(element.dataset.index);
      const columns = ensureItemActiveColumns(ref.item);
      if (!Number.isInteger(idx) || idx < 0 || idx >= columns.length) return;
      const column = columns[idx];
      removeItemColumn(ref.item, column);
      markChanged();
      renderRoute({ keepScroll: true });
      renderItemDialog();
      toast(`已移出「${column}」栏目`);
      return;
    }
    if (action === 'move-item-column') {
      const state = ui.itemEditor;
      const ref = state && state.mode === 'item' ? getInventoryItemRef(state.kind, state.id) : null;
      if (!ref) return;
      const idx = Number(element.dataset.index);
      const dir = Number(element.dataset.dir) || 0;
      if (!moveItemColumn(ref.item, idx, dir)) return;
      markChanged();
      renderRoute({ keepScroll: true });
      renderItemDialog();
      return;
    }
    if (action === 'save-item-as-format') {
      const state = ui.itemEditor;
      const ref = state && state.mode === 'item' ? getInventoryItemRef(state.kind, state.id) : null;
      if (!ref) return;
      const keys = ITEM_TOOLS.resolveItemColumns(ref.item, current.itemFormats);
      if (!keys.length) { toast('当前物品还没有可保存的栏目', 'error', 3600); return; }
      const baseName = String(ref.item.name || '').trim();
      const normalized = ITEM_TOOLS.normalizeCustomItemFormat({ id: uid('format'), name: (baseName ? baseName + ' · ' : '自定义') + '格式', fields: keys }, uid);
      if (!normalized) { toast('自定义模板保存失败', 'error', 3600); return; }
      if (!Array.isArray(current.itemFormats)) current.itemFormats = [];
      current.itemFormats.push(normalized);
      markChanged();
      renderItemDialog();
      toast(`已将当前 ${normalized.fields.length} 个栏目存为自定义模板「${normalized.name}」`, 'success', 4200);
      return;
    }
    if (action === 'add-custom-format') {
      if (!Array.isArray(current.itemFormats)) current.itemFormats = [];
      const normalized = ITEM_TOOLS.normalizeCustomItemFormat({ id: uid('format'), name: '自定义格式 ' + (current.itemFormats.length + 1), fields: [] }, uid);
      if (!normalized) return;
      current.itemFormats.push(normalized);
      if (ui.itemEditor && ui.itemEditor.mode === 'formats') ui.itemEditor.editingId = normalized.id;
      markChanged();
      renderItemDialog();
      requestAnimationFrame(() => {
        const input = $(`#itemDialog [data-bind="itemFormats.${current.itemFormats.length - 1}.name"]`);
        if (input) { input.focus(); if (typeof input.select === 'function') input.select(); }
      });
      return;
    }
    if (action === 'add-custom-format-field') {
      const idx = Number(element.dataset.index);
      const format = Array.isArray(current.itemFormats) ? current.itemFormats[idx] : null;
      if (!format) return;
      if (!Array.isArray(format.fields)) format.fields = [];
      if (format.fields.length >= 30) { toast('每个自定义格式最多 30 个默认栏目', 'error', 3600); return; }
      format.fields.push('');
      markChanged();
      renderItemDialog();
      return;
    }
    if (action === 'remove-custom-format-field') {
      const idx = Number(element.dataset.index);
      const fieldIndex = Number(element.dataset.fieldIndex);
      const format = Array.isArray(current.itemFormats) ? current.itemFormats[idx] : null;
      if (!format || !Array.isArray(format.fields)) return;
      if (!Number.isInteger(fieldIndex) || fieldIndex < 0 || fieldIndex >= format.fields.length) return;
      format.fields.splice(fieldIndex, 1);
      markChanged();
      renderItemDialog();
      return;
    }
    if (action === 'remove-custom-format') {
      const id = element.dataset.id || '';
      const list = Array.isArray(current.itemFormats) ? current.itemFormats : [];
      const idx = list.findIndex(fmt => fmt && fmt.id === id);
      if (idx < 0) return;
      const name = String(list[idx].name || '').trim() || '未命名自定义格式';
      const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-REMOVE-FORMAT-TITLE', '删除这个自定义格式？'), text: `将删除自定义格式「${name}」。已经使用它的物品会保留原有栏目内容。`, confirmLabel: uiLabel('UI-CONFIRM-REMOVE-FORMAT-OK', '删除格式') });
      if (!ok) return;
      list.splice(idx, 1);
      if (ui.itemEditor && ui.itemEditor.mode === 'formats' && ui.itemEditor.editingId === id) ui.itemEditor.editingId = null;
      markChanged();
      renderItemDialog();
      toast(`已删除自定义格式「${name}」`);
      return;
    }

    // Relations
    if (action === 'add-relation') {
      const kind = element.dataset.kind;
      current.relations[kind].push({ id: uid('relation'), name: '', relation: '', summary: '' });
      markChanged();
      renderRoute({ keepScroll: true, focusBind: `relations.${kind}.${current.relations[kind].length - 1}.name` });
      return;
    }
    if (action === 'remove-relation') {
      const kind = element.dataset.kind;
      const list = current.relations[kind];
      const index = list.findIndex(r => r.id === element.dataset.id);
      if (index < 0) return;
      const rel = list[index];
      if (rel.name.trim() || rel.relation.trim() || rel.summary.trim()) {
        const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-REMOVE-RELATION-TITLE', '移除这条关系？'), text: uiCopy('CF-07', 0, { 名字: rel.name.trim() || '未命名关系', 人脉或怨缠: kind === 'allies' ? '人脉' : '怨缠' }), confirmLabel: uiLabel('UI-CONFIRM-REMOVE-RELATION-OK', '移除关系') });
        if (!ok) return;
      }
      list.splice(index, 1);
      markChanged();
      renderRoute({ keepScroll: true });
      return;
    }

    // Character manager
    if (action === 'new-char') {
      const saved = await flushSave();
      if (!saved) { toast(uiCopy('XC-18', 0, { 动作: '新建' }), 'error', 4600); return; }
      const fresh = createBlank('未命名角色');
      let created;
      try {
        const response = await apiRequest('/characters', { method: 'POST', body: { character: fresh } });
        created = normalizeCharacter(response.character);
        serverRevisions.set(created.id, response.revision);
        RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      } catch (error) { toast('无法在后端新建角色：' + (error && error.message ? error.message : '网络错误'), 'error', 5000); return; }
      store.characters.push(created);
      current = created;
      ui.boostSelectedAttrs = [];
      ui.revealedCustomResources = [];
      ui.starterGearExpanded = false;
      resetMobileViewState();
      store.activeId = created.id;
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.selectedAttr = 'strength'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      setSaveState('saved');
      const dialog = $('#charDialog'); if (dialog && dialog.open) dialog.close();
      go('profile', { focusBind: 'profile.name' });
      toast('已新建一张空白角色卡');
      return;
    }
    if (action === 'switch-char') {
      const target = store.characters.find(c => c.id === element.dataset.id);
      if (!target || target.id === current.id) return;
      const saved = await flushSave();
      if (!saved) { toast(uiCopy('XC-18', 0, { 动作: '切换' }), 'error', 4600); return; }
      current = target; store.activeId = target.id;
      ui.boostSelectedAttrs = [];
      ui.revealedCustomResources = [];
      ui.starterGearExpanded = false;
      resetMobileViewState();
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      const dialog = $('#charDialog'); if (dialog && dialog.open) dialog.close();
      setSaveState('saved');
      go('overview');
      toast(`已切换到「${target.profile.name.trim() || '未命名角色'}」`);
      return;
    }
    if (action === 'duplicate-char') {
      const source = store.characters.find(c => c.id === element.dataset.id);
      if (!source) return;
      let copyChar;
      const saved = await flushSave();
      if (!saved) { toast(uiCopy('XC-18', 0, { 动作: '复制' }), 'error', 4600); return; }
      try {
        const response = await apiRequest(`/characters/${encodeURIComponent(source.id)}/clone`, { method: 'POST', body: { name: (source.profile.name.trim() || '未命名角色') + ' · 副本' } });
        copyChar = normalizeCharacter(response.character);
        serverRevisions.set(copyChar.id, response.revision);
        RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      } catch (error) { toast('复制角色失败：' + (error && error.message ? error.message : '网络错误'), 'error', 5000); return; }
      store.characters.push(copyChar);
      current = copyChar; store.activeId = copyChar.id;
      ui.boostSelectedAttrs = [];
      ui.revealedCustomResources = [];
      ui.starterGearExpanded = false;
      resetMobileViewState();
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      setSaveState('saved');
      const dialog = $('#charDialog'); if (dialog && dialog.open) dialog.close();
      go('overview');
      toast(`已复制为「${copyChar.profile.name}」`);
      return;
    }
    if (action === 'delete-char') {
      const target = store.characters.find(c => c.id === element.dataset.id);
      if (!target) return;
      const name = target.profile.name.trim() || '未命名角色';
      const ok = await confirmAction({ title: uiLabel('UI-CONFIRM-DELETE-CHAR-TITLE', '删除这张角色卡？'), text: uiCopy('CF-08', 0, { 角色名: name }), confirmLabel: uiLabel('UI-CONFIRM-DELETE-CHAR-OK', '永久删除') });
      if (!ok) return;
      const saved = await flushSave();
      if (!saved) { toast(uiCopy('XC-18', 0, { 动作: '删除' }), 'error', 4600); return; }
      try { await apiRequest(`/characters/${encodeURIComponent(target.id)}`, { method: 'DELETE' }); }
      catch (error) { toast('删除角色失败：' + (error && error.message ? error.message : '网络错误'), 'error', 5000); return; }
      const wasCurrent = target.id === current.id;
      store.characters = store.characters.filter(c => c.id !== target.id);
      if (!store.characters.length) {
        try {
          const replacement = await createBlankOnServer('未命名角色');
          store.characters.push(replacement);
          RUNTIME.lastSavedAt = replacement.updatedAt || Date.now();
        } catch (error) { toast('已删除原角色，但新建空白角色失败：' + (error && error.message ? error.message : '网络错误'), 'error', 5200); renderRoute({ keepScroll: true }); return; }
      }
      if (wasCurrent || !store.characters.some(c => c.id === current.id)) {
        current = store.characters[0];
        ui.boostSelectedAttrs = [];
        ui.revealedCustomResources = [];
        ui.starterGearExpanded = false;
        resetMobileViewState();
      }
      store.activeId = current.id;
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      setSaveState('saved');
      if (wasCurrent) {
        const dialog = $('#charDialog'); if (dialog && dialog.open) dialog.close();
        go('overview');
      } else {
        renderCharDialog();
        renderRoute({ keepScroll: true });
        refreshLive();
      }
      toast(`已删除「${name}」`);
      return;
    }
    if (action === 'import-char') {
      await openImportPicker();
      return;
    }
    if (action === 'import-char-xlsx') {
      openXlsxImportPicker();
      return;
    }
    if (action === 'export-char') { await exportCurrent(); return; }
  }

  // ------------------------------------------------------------------------
  // Import / export / print / clipboard
  // ------------------------------------------------------------------------

  async function writeBackupFile(fileName, text) {
    const platform = window.ShixiPlatform;
    if (platform && typeof platform.exportJson === 'function') {
      try {
        const result = await platform.exportJson(fileName, text);
        if (result && result.handled) {
          if (result.cancelled) return 'cancelled';
          if (!result.ok) throw new Error(result.error || '系统没有保存文件');
          return 'ok';
        }
      } catch (error) {
        toast('导出失败：' + (error && error.message ? error.message : '无法保存备份'), 'error', 5200);
        return 'error';
      }
    }
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return 'ok';
  }

  function backupFileName(name, suffix = '') {
    const safeName = name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40) || '未命名角色';
    const date = new Date().toISOString().slice(0, 10);
    return `时隙卡册_${safeName}_${date}${suffix}.json`;
  }

  async function exportCurrent() {
    const name = current.profile.name.trim() || '未命名角色';
    const payload = {
      app: '时隙卡册',
      format: 'shixi-codex-character',
      formatVersion: 1,
      baseline: BASELINE_NAME,
      exportedAt: new Date().toISOString(),
      character: current,
    };
    const text = JSON.stringify(payload, null, 2);
    const status = await writeBackupFile(backupFileName(name), text);
    if (status === 'ok') toast(`已导出「${name}」的角色备份`);
    else if (status === 'cancelled') toast('已取消导出');
  }

  async function exportCurrentWithImages() {
    if (!RUNTIME.ready) { toast('角色还没有连接后端，暂时无法导出含立绘的完整备份', 'error', 4200); return; }
    const charId = current.id;
    const name = current.profile.name.trim() || '未命名角色';
    const saved = await flushSave();
    if (!saved) { toast('当前角色尚未保存成功，暂时无法导出完整备份', 'error', 4600); return; }
    try {
      const gallery = await apiRequest(`/characters/${encodeURIComponent(charId)}/images`);
      const images = Array.isArray(gallery && gallery.images)
        ? gallery.images.filter(img => img && typeof img.dataUrl === 'string').map(img => ({
          id: img.id, label: img.label || '', mime: img.mime || '', width: img.width || 0, height: img.height || 0,
          sizeBytes: img.sizeBytes || 0, createdAt: img.createdAt || 0, dataUrl: img.dataUrl,
        }))
        : [];
      const avatar = gallery && gallery.avatar && typeof gallery.avatar.dataUrl === 'string'
        ? { imageId: gallery.avatar.imageId || '', crop: gallery.avatar.crop || null, dataUrl: gallery.avatar.dataUrl }
        : null;
      const exportedChar = current && current.id === charId ? current : normalizeCharacter(current);
      const payload = {
        app: '时隙卡册',
        format: 'shixi-codex-character',
        formatVersion: 1,
        baseline: BASELINE_NAME,
        exportedAt: new Date().toISOString(),
        fullBackup: true,
        character: exportedChar,
        embeddedImages: { images, avatar },
      };
      const text = JSON.stringify(payload);
      const status = await writeBackupFile(backupFileName(name, '_完整备份'), text);
      if (status === 'ok') toast(`已导出「${name}」的完整备份（含 ${images.length} 张立绘）`, 'success', 3600);
      else if (status === 'cancelled') toast('已取消导出');
    } catch (error) {
      toast('导出完整备份失败：' + (error && error.message ? error.message : '后端没有响应'), 'error', 5200);
    }
  }

  function extractEmbeddedImages(parsed) {
    const source = parsed && (parsed.embeddedImages || (parsed.character && parsed.character.embeddedImages));
    if (!source) return null;
    const images = Array.isArray(source) ? source : (Array.isArray(source.images) ? source.images : []);
    const avatar = !Array.isArray(source) && source.avatar && typeof source.avatar === 'object' ? source.avatar : null;
    return { images: images.filter(img => img && typeof img === 'object' && typeof img.dataUrl === 'string'), avatar };
  }

  function stripMediaMetaForImport(raw) {
    const copy = { ...raw, profile: raw.profile && typeof raw.profile === 'object' ? { ...raw.profile } : raw.profile };
    if (copy.profile && typeof copy.profile === 'object') {
      delete copy.profile.appearanceImages;
      delete copy.profile.avatarImageId;
      delete copy.profile.avatarCrop;
      delete copy.profile.avatarUpdatedAt;
    }
    delete copy.embeddedImages;
    return copy;
  }

  async function importCharacterText(text) {
    try {
      if (typeof text !== 'string') throw new Error('备份内容不是文本');
      if (text.length > 220 * 1024 * 1024) throw new Error('文件超过 220 MB，可能不是本程序导出的角色备份');
      const parsed = JSON.parse(text);
      const hasEmbedded = Boolean(parsed && (parsed.embeddedImages || (parsed.character && parsed.character.embeddedImages)));
      if (!hasEmbedded && text.length > 15 * 1024 * 1024) throw new Error('文件超过 15 MB，可能不是本程序导出的角色备份');
      const raw = parsed && parsed.format === 'shixi-codex-character' && parsed.character ? parsed.character : parsed;
      if (!raw || typeof raw !== 'object' || !raw.profile || typeof raw.profile !== 'object' || !Array.isArray(raw.skills)) throw new Error('没有找到本程序的角色卡结构');
      const legacyCount = raw.skills.filter(v => !v || typeof v !== 'object' || !getSkillProfession(v.professionCode)).length;
      if (legacyCount) throw new Error(`这份备份含有 ${legacyCount} 项旧版自由格式技能，现已不再支持；请先升级备份。`);
      const embedded = extractEmbeddedImages(parsed);
      const rawForCreate = stripMediaMetaForImport(raw);
      let imported = normalizeCharacter(rawForCreate);
      imported.id = uid('char');
      imported.createdAt = Date.now();
      imported.updatedAt = Date.now();
      const saved = await flushSave();
      if (!saved) { toast(uiCopy('XC-17'), 'error', 4800); return; }
      const response = await apiRequest('/characters', { method: 'POST', body: { character: imported } });
      imported = normalizeCharacter(response.character);
      serverRevisions.set(imported.id, response.revision);
      RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      store.characters.push(imported);
      current = imported;
      ui.boostSelectedAttrs = [];
      ui.revealedCustomResources = [];
      ui.starterGearExpanded = false;
      resetMobileViewState();
      store.activeId = imported.id;
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.selectedAttr = 'strength'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      setSaveState('saved');
      let restoredImages = 0;
      let restoredAvatar = false;
      const mediaErrors = [];
      if (embedded && (embedded.images.length || embedded.avatar)) {
        const newCharId = imported.id;
        const idMap = new Map();
        let firstRestoredImageId = '';
        for (const entry of embedded.images) {
          try {
            const label = String(entry.label || '立绘').slice(0, 100);
            const imageResponse = await apiRequest(`/characters/${encodeURIComponent(newCharId)}/images`, {
              method: 'POST',
              body: { dataUrl: entry.dataUrl, label, width: Number(entry.width) || 0, height: Number(entry.height) || 0 },
            });
            applyCharacterMediaResult(imageResponse);
            const latest = currentAppearanceImages();
            const newId = (imageResponse.image && imageResponse.image.id) || (latest.length ? latest[latest.length - 1].id : '');
            if (entry.id && newId) idMap.set(entry.id, newId);
            if (newId && !firstRestoredImageId) firstRestoredImageId = newId;
            restoredImages += 1;
          } catch (error) {
            mediaErrors.push(`立绘恢复失败：${error && error.message ? error.message : '未知错误'}`);
          }
        }
        const avatar = embedded.avatar;
        if (avatar) {
          const mappedId = (avatar.imageId && idMap.get(avatar.imageId)) || firstRestoredImageId || '';
          if (mappedId && typeof avatar.dataUrl === 'string') {
            try {
              const avatarBody = { imageId: mappedId, avatarDataUrl: avatar.dataUrl };
              const crop = normalizeAvatarCropValue(avatar.crop);
              if (crop) avatarBody.avatarCrop = crop;
              const avatarResponse = await apiRequest(`/characters/${encodeURIComponent(newCharId)}/avatar`, { method: 'PUT', body: avatarBody });
              applyCharacterMediaResult(avatarResponse);
              restoredAvatar = true;
            } catch (error) {
              mediaErrors.push(`头像恢复失败：${error && error.message ? error.message : '未知错误'}`);
            }
          } else if (mappedId) {
            try {
              const avatarBody = { imageId: mappedId };
              const crop = normalizeAvatarCropValue(avatar.crop);
              if (crop) avatarBody.avatarCrop = crop;
              const avatarResponse = await apiRequest(`/characters/${encodeURIComponent(newCharId)}/avatar`, { method: 'PUT', body: avatarBody });
              applyCharacterMediaResult(avatarResponse);
              restoredAvatar = true;
            } catch (error) {
              mediaErrors.push(`头像恢复失败：${error && error.message ? error.message : '未知错误'}`);
            }
          }
        }
      }
      current = store.characters.find(c => c.id === imported.id) || current;
      updateChrome();
      const charDialog = $('#charDialog'); if (charDialog && charDialog.open) charDialog.close();
      go('overview');
      const restoredParts = [];
      if (restoredImages) restoredParts.push(`${restoredImages} 张立绘`);
      if (restoredAvatar) restoredParts.push('头像');
      if (restoredParts.length) toast(`已导入「${imported.profile.name.trim() || '未命名角色'}」，并恢复 ${restoredParts.join('、')}`, 'success', 4200);
      else toast(uiCopy('XC-16', 0, { 角色名: imported.profile.name.trim() || '未命名角色' }));
      if (mediaErrors.length) toast(`部分外貌数据未恢复：${mediaErrors.slice(0, 2).join('；')}`, 'error', 5600);
    } catch (error) {
      toast('导入失败：' + (error && error.message ? error.message : '无法解析这个文件'), 'error', 4800);
    }
  }

  async function handleImportFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    try {
      if (/\.xlsx$/i.test(file.name || '') || /spreadsheetml/i.test(file.type || '')) {
        await importXlsxFile(file);
        return;
      }
      if (file.size > 220 * 1024 * 1024) throw new Error('文件超过 220 MB，可能不是本程序导出的角色备份');
      await importCharacterText(await file.text());
    } catch (error) {
      toast('导入失败：' + (error && error.message ? error.message : '无法读取这个文件'), 'error', 4800);
    }
  }

  function readFileBuffer(file) {
    if (file && typeof file.arrayBuffer === 'function') return file.arrayBuffer();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(new Error('无法读取文件内容'));
      reader.readAsArrayBuffer(file);
    });
  }

  function openXlsxImportPicker() {
    const input = $('#importXlsxFile');
    if (!input) { toast('当前环境不支持选择 Excel 文件', 'error', 4200); return; }
    input.value = '';
    input.click();
  }

  async function handleXlsxImportFile(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    await importXlsxFile(file);
  }

  async function importXlsxFile(file) {
    try {
      if (!file) throw new Error('没有选择文件');
      if (!XLSX_IMPORT || typeof XLSX_IMPORT.parseXlsxCharacter !== 'function') throw new Error('旧版 Excel 解析模块尚未加载');
      if (file.size > 60 * 1024 * 1024) throw new Error('文件超过 60 MB，可能不是标准 1.3.0 角色卡');
      const buffer = await readFileBuffer(file);
      const parsed = XLSX_IMPORT.parseXlsxCharacter(new Uint8Array(buffer), {
        fileName: file.name || '',
        skillTools: window.SHIXI_SKILL_TOOLS,
        itemTools: window.SHIXI_ITEM_TOOLS,
      });
      let imported = normalizeCharacter(parsed.character);
      imported.id = uid('char');
      imported.createdAt = Date.now();
      imported.updatedAt = Date.now();
      const savedBefore = await flushSave();
      if (!savedBefore) { toast(uiCopy('XC-17'), 'error', 4800); return; }
      const response = await apiRequest('/characters', { method: 'POST', body: { character: imported } });
      imported = normalizeCharacter(response.character);
      serverRevisions.set(imported.id, response.revision);
      RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      store.characters.push(imported);
      current = imported;
      ui.boostSelectedAttrs = [];
      ui.revealedCustomResources = [];
      ui.starterGearExpanded = false;
      resetMobileViewState();
      store.activeId = imported.id;
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.selectedAttr = 'strength'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      setSaveState('saved');
      updateChrome();
      const charDialog = $('#charDialog'); if (charDialog && charDialog.open) charDialog.close();
      go('overview');
      showXlsxImportReport(parsed, imported);
      const warningCount = Array.isArray(parsed.warnings) ? parsed.warnings.length : 0;
      const importedName = imported.profile.name.trim() || '未命名角色';
      toast(warningCount ? `已导入「${importedName}」，有 ${warningCount} 项非标准内容已丢弃` : `已导入旧版 Excel 角色卡「${importedName}」`, 'success', 4600);
    } catch (error) {
      toast('导入旧版 Excel 角色卡失败：' + (error && error.message ? error.message : '无法解析这个文件'), 'error', 6200);
    }
  }

  function showXlsxImportReport(parsed, character) {
    const dialog = $('#cloudDialog');
    if (!dialog) return;
    const summary = parsed && parsed.summary ? parsed.summary : {};
    const warnings = Array.isArray(parsed && parsed.warnings) ? parsed.warnings : [];
    const name = character.profile.name.trim() || summary.name || '未命名角色';
    const cls = character.profile.cls || summary.cls || '未指定职业';
    const level = character.profile.level;
    const meta = cls + (level ? ' · Lv.' + level : ' · 未定级');
    const stats = [
      ['属性来源', '天赋 ' + (summary.talentItems || 0) + ' 项 · 增减 ' + (summary.extraItems || 0) + ' 项 · 特殊 ' + (summary.specials || 0) + ' 项'],
      ['技能', (summary.skills || character.skills.length) + ' 项'],
      ['特性', '自选 ' + (summary.traits || character.customTraits.length) + ' 项' + (summary.classCore ? ' · 职业核心已导入' : '')],
      ['物品', '背包 ' + (summary.backpack || character.inventory.backpack.length) + ' 件 · 仓库 ' + (summary.warehouse || character.inventory.warehouse.length) + ' 件'],
      ['账单', (summary.resources || 0) + ' 种资源 · ' + (summary.resourceEntries || 0) + ' 笔流水'],
      ['人际关系', '人脉 ' + (summary.allies || character.relations.allies.length) + ' 条 · 怨缠 ' + (summary.grudges || character.relations.grudges.length) + ' 条'],
    ];
    let warningHtml = '';
    if (warnings.length) {
      const rows = warnings.map(item => {
        const loc = [item.sheet || '未知工作表', item.cell].filter(Boolean).join(' · ');
        const preview = item.preview ? '<span class="xlsx-warning-preview">原内容：' + esc(item.preview) + '</span>' : '';
        return '<li><span class="xlsx-warning-loc">' + esc(loc) + '</span>：' + esc(item.reason || '非标准内容') + preview + '</li>';
      }).join('');
      warningHtml = '<div class="xlsx-report-warnings" role="alert"><h3>' + icon('info') + esc(uiLabel('UI-XLSX-REPORT-WARNINGS', '以下非标准内容已自动丢弃')) + '（' + warnings.length + ' 项）</h3><ul>' + rows + '</ul></div>';
    } else {
      warningHtml = '<div class="xlsx-report-clean">' + icon('check') + '<span>' + esc(uiLabel('UI-XLSX-REPORT-CLEAN', '未发现需要丢弃的非标准内容，整张角色卡已完整导入。')) + '</span></div>';
    }
    const statHtml = stats.map(pair => '<div class="xlsx-report-stat"><span>' + esc(pair[0]) + '</span><strong>' + esc(pair[1]) + '</strong></div>').join('');
    const fileLabel = summary.fileName ? summary.fileName : '旧版 Excel 文件';
    dialog.innerHTML = '<div class="modal-card xlsx-report-card">'
      + '<div class="modal-head"><div><p class="eyebrow">' + esc(uiLabel('UI-XLSX-REPORT-EYEBROW', 'LEGACY XLSX IMPORT · 1.3.0')) + '</p><h2>' + icon('upload') + esc(uiLabel('UI-XLSX-REPORT-TITLE', '旧版 Excel 角色卡导入报告')) + '</h2><p>已从 ' + esc(fileLabel) + ' 导入并保存为新角色；非标准格式内容已自动丢弃，不会写入当前角色。</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="' + esc(uiLabel('UI-BTN-CLOSE', '关闭')) + '">' + icon('close') + '</button></div>'
      + '<div class="modal-body"><div class="xlsx-report-hero"><strong>' + esc(name) + '</strong><span>' + esc(meta) + '</span></div>'
      + '<div class="xlsx-report-stats">' + statHtml + '</div>'
      + '<div class="xlsx-report-extra">知识 ' + (summary.knowledge || character.knowledge.length) + ' 条 · 经历 ' + (summary.journal || character.journal.length) + ' 条 · 自定义属性来源 ' + (summary.customAttrs || 0) + ' 条</div>'
      + warningHtml + '</div>'
      + '<div class="modal-foot"><span class="skill-foot-note">' + icon('check') + (warnings.length ? '有效数据已保留，以上项目已丢弃' : '全部字段均为标准 1.3.0 布局') + '</span><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">' + esc(uiLabel('UI-XLSX-REPORT-DONE', '完成')) + '</button></div>'
      + '</div>';
    if (!dialog.open) dialog.showModal();
  }

  async function openImportPicker() {
    const platform = window.ShixiPlatform;
    if (platform && typeof platform.importJson === 'function') {
      let result;
      try { result = await platform.importJson(); }
      catch (error) { toast('导入失败：' + (error && error.message ? error.message : '无法打开文件选择器'), 'error', 4800); return; }
      if (result && result.handled) {
        if (result.cancelled) return;
        if (!result.ok || typeof result.text !== 'string') { toast('导入失败：' + (result.error || '系统没有返回文件内容'), 'error', 4800); return; }
        await importCharacterText(result.text);
        return;
      }
    }
    $('#importFile')?.click();
  }

  async function printCurrentPage() {
    const platform = window.ShixiPlatform;
    if (platform && typeof platform.printPage === 'function') {
      const started = await platform.printPage();
      if (!started) toast(uiCopy('XC-19'), 'error', 4800);
      return;
    }
    window.print();
  }

  async function copyText(text) {
    const platform = window.ShixiPlatform;
    if (platform && typeof platform.copyText === 'function') {
      try { if (await platform.copyText(text)) return true; } catch (error) { /* fall through */ }
    }
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) { /* fall through to legacy path */ }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed'; area.style.left = '-9999px'; area.style.top = '0';
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (error) { return false; }
  }

  // ------------------------------------------------------------------------
  // Cloud account, official catalog sync, workshop & share
  // ------------------------------------------------------------------------

  function cloudClient() {
    return window.SHIXI_CLOUD || null;
  }

  function cloudSession() {
    const client = cloudClient();
    return client ? client.getSession() : null;
  }

  function cloudErrorMessage(error, fallback = '云端请求失败') {
    if (error && typeof error.message === 'string' && error.message.trim()) return error.message.trim();
    return fallback;
  }

  function updateCloudChrome() {
    const btn = $('#cloudAccountBtn');
    if (!btn) return;
    const mark = $('#cloudAccountMark');
    const session = cloudSession();
    btn.classList.toggle('is-online', Boolean(session));
    const who = session && session.user ? (session.user.nickname || session.user.email || '') : '';
    const label = session ? `云端账号 · ${who || '已登录'}` : uiLabel('UI-TOP-CLOUD-ACCOUNT', '云端账号');
    btn.title = label;
    btn.setAttribute('aria-label', label);
    if (mark) mark.hidden = !session;
  }

  async function refreshCloudSession() {
    const client = cloudClient();
    if (!client) return;
    updateCloudChrome();
    if (!cloudSession()) return;
    try { await client.fetchMe(); } catch (error) { /* 401 已由云端客户端清理会话 */ }
    updateCloudChrome();
  }

  function cloudCatalogSyncStatusHtml() {
    const state = ui.cloud;
    if (!state.syncBusy && !state.syncError && !state.syncNote) return '';
    const cls = state.syncBusy ? 'is-busy' : (state.syncError ? 'is-error' : '');
    const text = state.syncBusy ? '正在从云端同步官方目录…' : (state.syncError || state.syncNote);
    return `<div class="cloud-sync-status ${cls}" role="status">${icon(state.syncError ? 'info' : 'cloud')}<span>${esc(text)}</span></div>`;
  }

  async function syncCloudCatalog() {
    const state = ui.cloud;
    const client = cloudClient();
    if (state.syncBusy) return;
    if (!client) {
      state.syncError = '云端客户端模块未加载，暂时无法从云端同步官方目录。';
      toast(state.syncError, 'error', 4200);
      return;
    }
    if (!RUNTIME.ready) { toast('角色卡后端尚未连接，暂时无法从云端同步官方目录。', 'error', 4200); return; }
    state.syncBusy = true;
    state.syncError = '';
    state.syncNote = '正在读取云端官方目录版本…';
    if (activeRoute === 'library' || activeRoute === 'items') renderRoute({ keepScroll: true });
    try {
      const cloudMeta = await client.getCatalogMeta();
      const remoteSkills = (cloudMeta && cloudMeta.skills) || {};
      const remoteItems = (cloudMeta && cloudMeta.items) || {};
      const localSkillsMeta = (await apiRequest('/official-skills/meta')).meta || {};
      const localItemsMeta = (await apiRequest('/official-items/meta')).meta || {};
      const skillsLatest = Boolean(remoteSkills.versionHash && localSkillsMeta.contentSha256 === remoteSkills.versionHash);
      const itemsLatest = Boolean(remoteItems.versionHash && localItemsMeta.contentSha256 === remoteItems.versionHash);
      if (skillsLatest && itemsLatest) {
        const skillTotal = Number(remoteSkills.count ?? remoteSkills.skillCount) || 0;
        const itemTotal = Number(remoteItems.count ?? remoteItems.itemCount) || 0;
        state.syncNote = `官方技能库与官方物品库已是最新（技能 ${skillTotal} 项，物品 ${itemTotal} 项）。`;
        toast(state.syncNote, 'success', 3600);
        return;
      }
      const body = {};
      if (!skillsLatest) {
        state.syncNote = '正在下载云端官方技能库…';
        if (activeRoute === 'library' || activeRoute === 'items') renderRoute({ keepScroll: true });
        body.skillsSnapshot = await client.fetchOfficialSkills();
      }
      if (!itemsLatest) {
        state.syncNote = '正在下载云端官方物品库…';
        if (activeRoute === 'library' || activeRoute === 'items') renderRoute({ keepScroll: true });
        body.itemsSnapshot = await client.fetchOfficialItems();
      }
      const applied = await apiRequest('/official-catalog/apply', { method: 'POST', body });
      const skillChanged = Boolean(applied && applied.skills && applied.skills.changed);
      const itemChanged = Boolean(applied && applied.items && applied.items.changed);
      const skillTotal = Number(applied && applied.skillsMeta && applied.skillsMeta.skillCount) || Number(applied && applied.skills && applied.skills.skillCount) || 0;
      const itemTotal = Number(applied && applied.itemsMeta && applied.itemsMeta.itemCount) || Number(applied && applied.items && applied.items.itemCount) || 0;
      if (skillChanged || itemChanged) {
        officialLibrary.loaded = false;
        officialLibrary.error = null;
        officialItemLibrary.loaded = false;
        officialItemLibrary.error = null;
        await Promise.all([loadOfficialLibrary(true), loadOfficialItemLibrary(true)]);
        state.syncNote = `已从云端同步官方目录：技能 ${skillTotal} 项${skillChanged ? '（已更新）' : ''}，物品 ${itemTotal} 项${itemChanged ? '（已更新）' : ''}。`;
        toast(`官方目录已从云端同步：技能 ${skillTotal} 项、物品 ${itemTotal} 项`, 'success', 4200);
      } else {
        state.syncNote = `官方技能库与官方物品库已是最新（技能 ${skillTotal} 项，物品 ${itemTotal} 项）。`;
        toast(state.syncNote, 'success', 3200);
      }
    } catch (error) {
      state.syncError = '云端同步失败：' + cloudErrorMessage(error, '网络异常') + '；本地官方库仍可正常使用。';
      toast(state.syncError, 'error', 5600);
    } finally {
      state.syncBusy = false;
      if (activeRoute === 'library' || activeRoute === 'items') renderRoute({ keepScroll: true });
    }
  }

  // ------------------------------------------------------------------------
  // 版本、热更新检查与版本管理弹窗
  // ------------------------------------------------------------------------

  const APP_VERSION = (typeof window.SHIXI_APP_VERSION === 'string' && window.SHIXI_APP_VERSION.trim()) || '0.5.0';

  function baseAppVersion() {
    return String(APP_VERSION).split('+')[0] || APP_VERSION;
  }

  function fallbackPlatformStatus() {
    return {
      canHotfix: false,
      platform: '',
      coreVersion: baseAppVersion(),
      activeHotfixVersion: '',
      hotfixStatus: '',
      pendingReload: false,
    };
  }

  function normalizePlatformStatus(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const fallback = fallbackPlatformStatus();
    return {
      canHotfix: source.canHotfix === true,
      platform: typeof source.platform === 'string' ? source.platform : '',
      coreVersion: typeof source.coreVersion === 'string' && source.coreVersion.trim() ? source.coreVersion.trim() : fallback.coreVersion,
      activeHotfixVersion: typeof source.activeHotfixVersion === 'string' ? source.activeHotfixVersion.trim() : '',
      hotfixStatus: typeof source.hotfixStatus === 'string' ? source.hotfixStatus : '',
      pendingReload: source.pendingReload === true,
    };
  }

  async function loadPlatformUpdateStatus() {
    let raw = null;
    try { raw = await window.ShixiPlatform?.getUpdateStatus?.(); } catch (error) { raw = null; }
    const status = normalizePlatformStatus(raw);
    ui.update.platform = status;
    refreshAppVersionText();
    return status;
  }

  function refreshAppVersionText() {
    const status = ui.update.platform;
    const active = status && status.activeHotfixVersion ? String(status.activeHotfixVersion) : '';
    const text = active || APP_VERSION;
    const label = $('#appVersionText');
    if (label) label.textContent = text;
    const button = $('#appVersionBtn');
    if (button) button.title = uiLabel('UI-UPD-BUTTON-TITLE', '查看版本与检查更新') + ' · ' + text;
  }

  async function ackHotfixIfSupported() {
    try { await window.ShixiPlatform?.ackHotfix?.(); } catch (error) { /* acknowledgement is best effort */ }
  }

  function updateReleaseUrl(raw) {
    const value = String(raw === undefined || raw === null ? '' : raw).trim();
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
    } catch (error) { /* invalid release url */ }
    return '';
  }

  function renderUpdateBanner() {
    const banner = $('#updateBanner');
    if (!banner) return;
    const state = ui.update;
    let html = '';
    if (state.banner === 'hotfix') {
      const hotfix = state.hotfixInstalled || state.hotfix || {};
      const version = hotfix.version ? ' v' + hotfix.version : '';
      html = `<div class="update-banner-inner">
        <span class="update-banner-icon" aria-hidden="true">${icon('spark')}</span>
        <div class="update-banner-copy"><strong>${esc(uiLabel('UI-UPD-BANNER-HOTFIX', '新补丁已就绪'))}${esc(version)}</strong><span>${esc(hotfix.notes || uiCopy('UPD-02'))}</span></div>
        <div class="update-banner-actions">
          <button type="button" class="btn btn-lime btn-sm" data-action="update-reload">${icon('check')}${esc(uiLabel('UI-UPD-RELOAD', '立即刷新生效'))}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="update-banner-dismiss">${esc(uiLabel('UI-UPD-LATER', '稍后'))}</button>
        </div>
      </div>`;
    } else if (state.banner === 'installer') {
      const installer = state.installer || {};
      const href = updateReleaseUrl(installer.releaseUrl) || '#';
      const version = installer.version ? ' v' + installer.version : '';
      html = `<div class="update-banner-inner">
        <span class="update-banner-icon" aria-hidden="true">${icon('download')}</span>
        <div class="update-banner-copy"><strong>${esc(uiLabel('UI-UPD-BANNER-INSTALLER', '发现新安装包'))}${esc(version)}</strong><span>${esc(installer.notes || uiCopy('UPD-03'))}</span></div>
        <div class="update-banner-actions">
          <a class="btn btn-primary btn-sm" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${icon('download')}${esc(uiLabel('UI-UPD-DOWNLOAD', '前往下载'))}</a>
          <button type="button" class="btn btn-ghost btn-sm" data-action="update-ignore-installer">${esc(uiLabel('UI-UPD-IGNORE', '忽略'))}</button>
        </div>
      </div>`;
    }
    banner.innerHTML = html;
    banner.hidden = !html;
  }

  function updateHotfixStatusText(status, ready) {
    if (ready) return uiLabel('UI-UPD-READY-NOTICE', '新补丁已就绪，刷新后生效。');
    if (!status || !status.canHotfix) return uiLabel('UI-UPD-NO-HOTFIX', '未启用热更新');
    if (status.hotfixStatus) return status.hotfixStatus;
    if (status.activeHotfixVersion) return '已启用 ' + status.activeHotfixVersion;
    return '未安装热更新';
  }

  function renderUpdateDialogHtml() {
    const state = ui.update;
    const status = state.platform || fallbackPlatformStatus();
    const running = status.activeHotfixVersion || APP_VERSION;
    const hotfixManifest = state.manifest && state.manifest.hotfix && typeof state.manifest.hotfix === 'object' ? state.manifest.hotfix : null;
    const installer = state.manifest && state.manifest.installer && typeof state.manifest.installer === 'object' ? state.manifest.installer : null;
    const latestHotfix = state.hotfixInstalled || hotfixManifest;
    const client = cloudClient();
    const installerUrl = installer ? updateReleaseUrl(installer.releaseUrl) : '';
    const installerNewer = Boolean(installer && client && typeof client.compareVersions === 'function' && client.compareVersions(String(installer.version || ''), status.coreVersion) > 0);
    const statusText = updateHotfixStatusText(status, state.ready);
    const notesParts = [];
    if (latestHotfix && latestHotfix.version) {
      notesParts.push(`<div class="update-note-item"><strong>热更新 v${esc(latestHotfix.version)}</strong><p>${esc(latestHotfix.notes || '暂无更新说明')}</p></div>`);
    }
    if (installer && installer.version) {
      notesParts.push(`<div class="update-note-item"><strong>安装包 v${esc(installer.version)}</strong><p>${esc(installer.notes || '暂无更新说明')}</p></div>`);
    }
    const notesHtml = notesParts.length
      ? notesParts.join('')
      : `<p class="update-notes-empty">${esc(uiLabel('UI-UPD-NOTES-EMPTY', '检查更新后可在这里查看最新补丁与安装包的更新说明。'))}</p>`;
    return `<div class="modal-card update-card">
      <div class="modal-head"><div><p class="eyebrow">${esc(uiLabel('UI-UPD-EYEBROW', 'ABOUT & UPDATES'))}</p><h2>${icon('spark')}${esc(uiLabel('UI-UPD-TITLE', '版本与热更新'))}</h2><p>${esc(uiCopy('UPD-01'))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="update-version-grid">
          <div class="update-version-item"><small>${esc(uiLabel('UI-UPD-CLIENT-VERSION', '客户端版本'))}</small><strong>${esc(APP_VERSION)}</strong></div>
          <div class="update-version-item"><small>${esc(uiLabel('UI-UPD-RUNTIME', '当前运行前端'))}</small><strong>${esc(running)}</strong></div>
          <div class="update-version-item"><small>${esc(uiLabel('UI-UPD-HOTFIX-STATUS', '热更新状态'))}</small><strong>${esc(statusText)}</strong></div>
          <div class="update-version-item"><small>${esc(uiLabel('UI-UPD-PLATFORM', '运行平台'))}</small><strong>${esc(status.platform || '浏览器')}</strong></div>
        </div>
        ${state.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(state.error)}</span></div>` : ''}
        ${state.notice ? `<div class="update-notice">${icon('info')}<span>${esc(state.notice)}</span></div>` : ''}
        <div class="update-notes"><h3>${esc(uiLabel('UI-UPD-NOTES-TITLE', '更新说明'))}</h3>${notesHtml}</div>
        <div class="update-actions">
          <button type="button" class="btn btn-primary btn-sm" data-action="update-check" ${state.checking ? 'disabled' : ''}>${icon('spark')}${esc(state.checking ? uiLabel('UI-UPD-CHECKING', '正在检查更新…') : uiLabel('UI-UPD-CHECK', '立即检查更新'))}</button>
          ${state.ready ? `<button type="button" class="btn btn-lime btn-sm" data-action="update-reload">${icon('check')}${esc(uiLabel('UI-UPD-RELOAD', '立即刷新生效'))}</button>` : ''}
          ${installerNewer && installerUrl ? `<a class="btn btn-soft btn-sm" href="${esc(installerUrl)}" target="_blank" rel="noopener noreferrer">${icon('download')}${esc(uiLabel('UI-UPD-DOWNLOAD', '前往下载'))}${installer.version ? ' v' + esc(installer.version) : ''}</a>` : ''}
          ${status.canHotfix ? `<button type="button" class="btn btn-sm update-rollback-btn" data-action="update-rollback" ${state.busy ? 'disabled' : ''}>${icon('trash')}${esc(uiLabel('UI-UPD-ROLLBACK', '回退到安装包内置版本（清除热更）'))}</button>` : ''}
        </div>
        <div class="cloud-note">${icon('shield')}<span>${esc(uiLabel('UI-UPD-FOOT-NOTE', '热更新安装包只包含前端资源，角色数据保存在本机后端。'))}</span></div>
      </div>
      <div class="modal-foot"><span class="update-foot-note">${icon('info')}${esc(uiLabel('UI-UPD-BUTTON-TITLE', '查看版本与检查更新'))}</span><button type="button" class="btn btn-primary btn-sm" data-action="close-dialog">${esc(uiLabel('UI-BTN-DONE', '完成'))}</button></div>
    </div>`;
  }

  async function checkAppUpdates({ silent = false } = {}) {
    const state = ui.update;
    if (state.checking) {
      if (!silent) toast(uiLabel('UI-UPD-CHECKING-BUSY', '正在检查更新，请稍候…'));
      return;
    }
    const client = cloudClient();
    state.checking = true;
    state.error = '';
    if (!silent) {
      state.notice = uiLabel('UI-UPD-CHECKING', '正在检查更新…');
      if (ui.cloud.dialog === 'update') renderCloudDialog();
    }
    try {
      if (!client || typeof client.fetchUpdateManifest !== 'function' || typeof client.compareVersions !== 'function' || typeof client.downloadHotfixHtml !== 'function') {
        throw new Error('更新模块没有加载。');
      }
      const status = await loadPlatformUpdateStatus();
      if (status.pendingReload) {
        if (!state.hotfixInstalled) state.hotfixInstalled = { version: status.activeHotfixVersion || baseAppVersion(), notes: '', publishedAt: '' };
        state.ready = true;
      }
      const manifest = await client.fetchUpdateManifest();
      if (manifest.schemaVersion !== undefined && Number(manifest.schemaVersion) !== 1) throw new Error('更新清单版本不受支持。');
      const hotfix = manifest.hotfix && typeof manifest.hotfix === 'object' ? manifest.hotfix : null;
      const installer = manifest.installer && typeof manifest.installer === 'object' ? manifest.installer : null;
      state.manifest = manifest;
      state.hotfix = hotfix;
      state.installer = installer;

      const coreVersion = status.coreVersion || baseAppVersion();
      const activeHotfixVersion = status.activeHotfixVersion || '';
      const currentHotfixVersion = activeHotfixVersion || coreVersion;
      const canHotfix = status.canHotfix === true;

      if (canHotfix && hotfix && typeof hotfix.version === 'string' && hotfix.version.trim() && typeof hotfix.url === 'string' && hotfix.url.trim() && typeof hotfix.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(hotfix.sha256.trim())) {
        const hotfixVersion = hotfix.version.trim();
        const minCoreVersion = typeof hotfix.minCoreVersion === 'string' && hotfix.minCoreVersion.trim() ? hotfix.minCoreVersion.trim() : '0.0.0';
        const newerHotfix = client.compareVersions(hotfixVersion, currentHotfixVersion) > 0;
        const coreSupported = client.compareVersions(coreVersion, minCoreVersion) >= 0;
        const alreadyInstalled = state.ready && state.hotfixInstalled && state.hotfixInstalled.version === hotfixVersion;
        if (newerHotfix && coreSupported && !alreadyInstalled) {
          const platform = window.ShixiPlatform;
          if (!platform || typeof platform.installHotfix !== 'function') throw new Error('当前环境不支持安装热更新。');
          const downloaded = await client.downloadHotfixHtml(hotfix.url);
          const expectedSha = String(hotfix.sha256).trim().toLowerCase();
          if (!expectedSha || downloaded.sha256 !== expectedSha) throw new Error('热更新文件校验失败（SHA-256 不匹配）。');
          state.installing = true;
          const result = await platform.installHotfix({
            html: downloaded.html,
            version: hotfixVersion,
            sha256: downloaded.sha256,
            notes: typeof hotfix.notes === 'string' ? hotfix.notes : '',
          });
          if (!result || result.ok !== true) throw new Error(result && result.error ? String(result.error) : '热更新安装失败。');
          state.hotfixInstalled = {
            version: typeof result.version === 'string' && result.version ? result.version : hotfixVersion,
            notes: typeof hotfix.notes === 'string' ? hotfix.notes : '',
            publishedAt: typeof hotfix.publishedAt === 'string' ? hotfix.publishedAt : '',
          };
          state.ready = true;
        }
      }

      let showInstaller = false;
      if (!state.ready && installer && typeof installer.version === 'string' && installer.version.trim()) {
        const dismissed = typeof client.getDismissedInstallerVersion === 'function' ? client.getDismissedInstallerVersion() : '';
        showInstaller = client.compareVersions(installer.version.trim(), coreVersion) > 0 && dismissed !== installer.version.trim();
      }
      state.banner = state.ready ? 'hotfix' : (showInstaller ? 'installer' : '');
      if (!silent) {
        state.notice = state.ready
          ? uiLabel('UI-UPD-READY-NOTICE', '新补丁已就绪，刷新后生效。')
          : (showInstaller ? uiLabel('UI-UPD-INSTALLER-NOTICE', '发现新版本安装包，可前往下载页获取。') : uiLabel('UI-UPD-LATEST', '当前已是最新版本。'));
      }
    } catch (error) {
      const message = error && error.message ? String(error.message) : '检查更新失败。';
      state.error = message;
      if (!silent) {
        state.notice = '';
        toast(uiLabel('UI-UPD-CHECK-FAILED', '检查更新失败：') + message, 'error', 4600);
      }
    } finally {
      state.checking = false;
      state.installing = false;
      state.checked = true;
      refreshAppVersionText();
      renderUpdateBanner();
      if (ui.cloud.dialog === 'update') renderCloudDialog();
    }
  }

  function openUpdateDialog() {
    ui.cloud.dialog = 'update';
    renderCloudDialog();
    const dialog = $('#cloudDialog');
    if (dialog && !dialog.open) dialog.showModal();
    loadPlatformUpdateStatus().then(() => {
      if (ui.cloud.dialog === 'update') renderCloudDialog();
      renderUpdateBanner();
    }).catch(() => {});
  }

  async function reloadHotfixNow() {
    const api = window.ShixiPlatform;
    try {
      if (api && typeof api.reloadHotfix === 'function') {
        const reloaded = await api.reloadHotfix();
        if (reloaded) { toast(uiLabel('UI-UPD-RELOADING', '正在刷新以应用新补丁…'), 'success', 2400); return; }
      }
    } catch (error) { /* fall through to the user-facing hint */ }
    toast(uiLabel('UI-UPD-RELOAD-FAILED', '当前环境无法自动刷新，请手动刷新页面后重试。'), 'error', 3800);
  }

  async function clearHotfixFallback() {
    const api = window.ShixiPlatform;
    const state = ui.update;
    if (!api || typeof api.clearHotfix !== 'function') {
      toast(uiLabel('UI-UPD-ROLLBACK-UNAVAILABLE', '当前环境不支持清除热更新。'), 'error', 3600);
      return;
    }
    if (state.busy) return;
    state.busy = true;
    if (ui.cloud.dialog === 'update') renderCloudDialog();
    try {
      const result = await api.clearHotfix();
      if (!result || result.ok !== true) throw new Error(result && result.error ? String(result.error) : '清除热更新失败。');
      state.ready = false;
      state.installing = false;
      state.hotfixInstalled = null;
      state.hotfix = null;
      state.banner = '';
      state.error = '';
      state.notice = uiLabel('UI-UPD-ROLLBACK-DONE', '已清除热更新，正在重新加载安装包内置版本…');
      await loadPlatformUpdateStatus();
      renderUpdateBanner();
      if (ui.cloud.dialog === 'update') renderCloudDialog();
      toast(state.notice, 'success', 3200);
      setTimeout(() => { try { window.location.reload(); } catch (error) { /* ignore */ } }, 600);
    } catch (error) {
      state.error = error && error.message ? String(error.message) : '清除热更新失败。';
      toast(state.error, 'error', 4400);
      if (ui.cloud.dialog === 'update') renderCloudDialog();
    } finally {
      state.busy = false;
      if (ui.cloud.dialog === 'update') renderCloudDialog();
    }
  }

  function openCloudDialogView(view) {
    ui.cloud.dialog = view;
    renderCloudDialog();
    const dialog = $('#cloudDialog');
    if (dialog && !dialog.open) dialog.showModal();
  }

  function renderCloudDialog() {
    const dialog = $('#cloudDialog');
    if (!dialog) return;
    const view = ui.cloud.dialog;
    if (!view) { dialog.innerHTML = ''; return; }
    let html = '';
    if (view === 'account') html = renderCloudAccountHtml();
    else if (view === 'share') html = renderCloudShareHtml();
    else if (view === 'import') html = renderCloudImportHtml();
    else if (view === 'publish') html = renderCloudPublishHtml();
    else if (view === 'update') html = renderUpdateDialogHtml();
    else html = renderCloudAccountHtml();
    dialog.innerHTML = html;
    requestAnimationFrame(() => {
      autoGrowAll(dialog);
      if (view === 'account') {
        const input = $('#cloudEmail') || $('#cloudNicknameInput');
        if (input) input.focus();
      } else if (view === 'import') {
        const input = $('#cloudShareCodeInput');
        if (input) input.focus();
      } else if (view === 'publish') {
        const input = $('#cloudPublishTitle');
        if (input) input.focus();
      }
    });
  }

  function openCloudAccountModal(tab) {
    if (tab) ui.cloud.accountTab = tab === 'register' ? 'register' : 'login';
    ui.cloud.error = '';
    if (ui.cloud.dialog === 'account' && $('#cloudDialog') && $('#cloudDialog').open) { renderCloudDialog(); return; }
    openCloudDialogView('account');
  }

  function renderCloudAccountHtml() {
    const state = ui.cloud;
    const session = cloudSession();
    if (!session) {
      const tab = state.accountTab === 'register' ? 'register' : 'login';
      const busy = state.busy;
      return `<div class="modal-card cloud-card">
        <div class="modal-head"><div><p class="eyebrow">CLOUD ACCOUNT</p><h2>${icon('cloud')}${esc(uiLabel('UI-CLOUD-DIALOG-TITLE', '云端账号'))}</h2><p>${esc(uiCopyLine('CLOUD-01', 0))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
        <div class="modal-body">
          <div class="cloud-tabs" role="tablist" aria-label="云端账号登录或注册">
            <button type="button" class="cloud-tab ${tab === 'login' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'login'}" data-action="cloud-account-tab" data-tab="login">${esc(uiLabel('UI-CLOUD-TAB-LOGIN', '登录'))}</button>
            <button type="button" class="cloud-tab ${tab === 'register' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'register'}" data-action="cloud-account-tab" data-tab="register">${esc(uiLabel('UI-CLOUD-TAB-REGISTER', '注册'))}</button>
          </div>
          <div class="cloud-form">
            <label class="field"><span class="field-label">${esc(uiLabel('UI-CLOUD-EMAIL-LABEL', '邮箱'))}</span><input id="cloudEmail" class="input" type="email" autocomplete="email" placeholder="name@example.com" value="${esc(state.emailDraft || '')}"></label>
            <label class="field"><span class="field-label">${esc(uiLabel('UI-CLOUD-PASSWORD-LABEL', '密码'))}</span><input id="cloudPassword" class="input" type="password" autocomplete="${tab === 'login' ? 'current-password' : 'new-password'}" placeholder="至少 6 位"></label>
            ${tab === 'register' ? `<label class="field"><span class="field-label">${esc(uiLabel('UI-CLOUD-NICKNAME-LABEL', '昵称'))}</span><input id="cloudNickname" class="input" type="text" maxlength="24" autocomplete="nickname" placeholder="1–24 个字符" value="${esc(state.nicknameDraft || '')}"></label>` : ''}
            ${state.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(state.error)}</span></div>` : ''}
            <button type="button" class="btn btn-primary" data-action="cloud-submit-auth" ${busy ? 'disabled' : ''}>${icon('cloud')}${esc(busy ? '正在连接云端…' : (tab === 'login' ? uiLabel('UI-CLOUD-LOGIN-BUTTON', '登录') : uiLabel('UI-CLOUD-REGISTER-BUTTON', '注册并登录')))}</button>
          </div>
          <div class="cloud-note">${icon('info')}<span>${esc(uiCopyLine('CLOUD-01', 1))}</span></div>
        </div>
      </div>`;
    }
    const user = session.user || {};
    const nickname = user.nickname || '云端用户';
    return `<div class="modal-card cloud-card">
      <div class="modal-head"><div><p class="eyebrow">CLOUD ACCOUNT</p><h2>${icon('cloud')}${esc(uiLabel('UI-CLOUD-PROFILE-TITLE', '我的云端账号'))}</h2><p>${esc(uiLabel('UI-CLOUD-PROFILE-NOTE', '登录后可跨设备管理工坊作品与角色分享。'))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="cloud-profile-card"><div class="cloud-avatar">${esc(firstChar(nickname))}</div><div><strong>${esc(nickname)}</strong><small>${esc(user.email || '')}</small></div><span class="chip chip-teal">${icon('check')}${esc(uiLabel('UI-CLOUD-ACCOUNT-SIGNED-IN', '已登录'))}</span></div>
        <div class="cloud-quick-grid">
          <button type="button" class="cloud-quick-card" data-action="cloud-goto-workshop-mine">${icon('spark')}<span><strong>${esc(uiLabel('UI-CLOUD-MY-WORKS', '我的工坊作品'))}</strong><small>查看、编辑或撤回已发布作品</small></span></button>
          <button type="button" class="cloud-quick-card" data-action="cloud-goto-my-shares">${icon('share')}<span><strong>${esc(uiLabel('UI-CLOUD-MY-SHARES', '我的云端分享'))}</strong><small>管理跨设备的角色卡分享码</small></span></button>
        </div>
        ${state.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(state.error)}</span></div>` : ''}
        <section class="cloud-section"><h3>${esc(uiLabel('UI-CLOUD-NICKNAME-SECTION', '修改昵称'))}</h3><div class="cloud-inline-form"><input id="cloudNicknameInput" class="input" type="text" maxlength="24" value="${esc(nickname)}" aria-label="新昵称" autocomplete="nickname"><button type="button" class="btn btn-soft btn-sm" data-action="cloud-save-nickname" ${state.busy ? 'disabled' : ''}>${esc(uiLabel('UI-CLOUD-SAVE-NICKNAME', '保存昵称'))}</button></div></section>
        <section class="cloud-section"><h3>${esc(uiLabel('UI-CLOUD-PASSWORD-SECTION', '修改密码'))}</h3><div class="cloud-inline-form"><input id="cloudCurrentPassword" class="input" type="password" placeholder="${esc(uiLabel('UI-CLOUD-CURRENT-PASSWORD', '当前密码'))}" aria-label="${esc(uiLabel('UI-CLOUD-CURRENT-PASSWORD', '当前密码'))}" autocomplete="current-password"><input id="cloudNewPassword" class="input" type="password" placeholder="${esc(uiLabel('UI-CLOUD-NEW-PASSWORD', '新密码（至少 6 位）'))}" aria-label="${esc(uiLabel('UI-CLOUD-NEW-PASSWORD', '新密码'))}" autocomplete="new-password"><button type="button" class="btn btn-soft btn-sm" data-action="cloud-change-password" ${state.busy ? 'disabled' : ''}>${esc(uiLabel('UI-CLOUD-CHANGE-PASSWORD', '修改密码'))}</button></div></section>
        <div class="cloud-foot-actions"><button type="button" class="btn btn-ghost btn-sm" data-action="cloud-open-share">${icon('share')}${esc(uiLabel('UI-CLOUD-SHARE-BUTTON', '分享到云端'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="cloud-open-import">${icon('download')}${esc(uiLabel('UI-CLOUD-IMPORT-BUTTON', '分享码导入'))}</button><button type="button" class="btn btn-danger btn-sm" data-action="cloud-logout">${esc(uiLabel('UI-CLOUD-LOGOUT', '退出登录'))}</button></div>
      </div>
    </div>`;
  }

  async function submitCloudAuth() {
    const state = ui.cloud;
    if (state.busy) return;
    const tab = state.accountTab === 'register' ? 'register' : 'login';
    const emailEl = $('#cloudEmail');
    const passEl = $('#cloudPassword');
    const nickEl = $('#cloudNickname');
    const email = emailEl ? emailEl.value.trim() : '';
    const password = passEl ? passEl.value : '';
    const nickname = nickEl ? nickEl.value.trim() : '';
    state.emailDraft = email;
    state.nicknameDraft = nickname;
    if (!email || !password) { state.error = '请输入邮箱和密码。'; renderCloudDialog(); return; }
    if (tab === 'register' && !nickname) { state.error = '请填写昵称（1–24 个字符）。'; renderCloudDialog(); return; }
    const client = cloudClient();
    if (!client) { state.error = '云端客户端模块未加载。'; renderCloudDialog(); return; }
    state.busy = true;
    state.error = '';
    renderCloudDialog();
    try {
      if (tab === 'register') await client.register({ email, password, nickname });
      await client.login({ email, password });
      state.busy = false;
      state.error = '';
      const session = client.getSession();
      const who = session && session.user ? (session.user.nickname || session.user.email || '') : '';
      toast(tab === 'register' ? `注册成功，已登录云端账号${who ? '：' + who : ''}` : `已登录云端账号${who ? '：' + who : ''}`, 'success', 3200);
      updateCloudChrome();
      ui.cloud.workshop.loaded = false;
      if (activeRoute === 'workshop') loadWorkshop(true);
      const afterLogin = state.afterLogin;
      state.afterLogin = '';
      if (afterLogin === 'share') {
        openCloudShareDialog();
      } else if (afterLogin === 'publish') {
        const pending = state.pendingPublish;
        state.pendingPublish = null;
        if (pending && pending.draft) openCloudPublishDialog(pending.draft);
        else await openWorkshopPublishBlank();
      } else if (afterLogin === 'workshop-mine') {
        ui.cloud.workshop.mine = true;
        ui.cloud.workshop.loaded = false;
        const dlg = $('#cloudDialog');
        if (dlg && dlg.open) dlg.close();
        if (activeRoute === 'workshop') await loadWorkshop(true); else go('workshop');
      } else {
        renderCloudDialog();
      }
    } catch (error) {
      state.busy = false;
      state.error = cloudErrorMessage(error, '登录失败，请检查网络后重试。');
      renderCloudDialog();
    }
  }

  async function saveCloudNickname() {
    const state = ui.cloud;
    const input = $('#cloudNicknameInput');
    const nickname = input ? input.value.trim() : '';
    if (!nickname) { state.error = '昵称不能为空。'; renderCloudDialog(); return; }
    if (state.busy) return;
    const client = cloudClient();
    if (!client) return;
    state.busy = true;
    state.error = '';
    renderCloudDialog();
    try {
      await client.updateProfile({ nickname });
      state.busy = false;
      state.error = '';
      updateCloudChrome();
      toast('昵称已更新', 'success', 2600);
      renderCloudDialog();
    } catch (error) {
      state.busy = false;
      state.error = cloudErrorMessage(error, '保存昵称失败，请稍后重试。');
      renderCloudDialog();
    }
  }

  async function changeCloudPassword() {
    const state = ui.cloud;
    const currentInput = $('#cloudCurrentPassword');
    const newInput = $('#cloudNewPassword');
    const currentPassword = currentInput ? currentInput.value : '';
    const newPassword = newInput ? newInput.value : '';
    if (!currentPassword || !newPassword) { state.error = '请输入当前密码和新密码。'; renderCloudDialog(); return; }
    if (Array.from(newPassword).length < 6) { state.error = '新密码至少 6 位。'; renderCloudDialog(); return; }
    if (state.busy) return;
    const client = cloudClient();
    if (!client) return;
    state.busy = true;
    state.error = '';
    renderCloudDialog();
    try {
      await client.updateProfile({ currentPassword, newPassword });
      state.busy = false;
      state.error = '';
      toast('密码已修改', 'success', 2600);
      renderCloudDialog();
    } catch (error) {
      state.busy = false;
      state.error = cloudErrorMessage(error, '修改密码失败，请稍后重试。');
      renderCloudDialog();
    }
  }

  function logoutCloud() {
    const client = cloudClient();
    if (client) client.clearSession();
    const state = ui.cloud;
    state.share.result = null;
    state.share.myShares = [];
    state.share.mySharesError = '';
    state.share.error = '';
    state.publish = null;
    state.pendingPublish = null;
    state.afterLogin = '';
    state.error = '';
    state.workshop.mine = false;
    state.workshop.ownIds = {};
    state.workshop.loaded = false;
    updateCloudChrome();
    toast('已退出云端账号', 'success', 2600);
    if (state.dialog === 'account') renderCloudDialog();
    if (activeRoute === 'workshop') loadWorkshop(true);
    const charDialog = $('#charDialog');
    if (charDialog && charDialog.open) renderCharDialog();
  }

  // ---------- Cloud share ----------

  function openCloudShareDialog() {
    if (!cloudSession()) {
      ui.cloud.afterLogin = 'share';
      openCloudAccountModal('login');
      toast('请先登录云端账号，再分享到云端。', 'error', 4200);
      return;
    }
    const state = ui.cloud.share;
    if (state.targetCharId !== current.id) {
      state.result = null;
      state.replaceExisting = true;
      state.includeGallery = true;
    }
    state.error = '';
    state.targetCharId = current.id;
    openCloudDialogView('share');
    loadMyShares();
  }

  function openCloudImportDialog() {
    ui.cloud.import.error = '';
    openCloudDialogView('import');
  }

  async function loadMyShares() {
    const state = ui.cloud.share;
    const client = cloudClient();
    if (!client || !cloudSession()) { state.myShares = []; return; }
    state.mySharesLoading = true;
    state.mySharesError = '';
    if (ui.cloud.dialog === 'share') renderCloudDialog();
    try {
      const data = await client.listMyShares();
      state.myShares = data && Array.isArray(data.items) ? data.items : [];
    } catch (error) {
      state.mySharesError = cloudErrorMessage(error, '暂时读不到我的云端分享。');
    } finally {
      state.mySharesLoading = false;
      if (ui.cloud.dialog === 'share') renderCloudDialog();
    }
  }

  function renderCloudShareHtml() {
    if (!cloudSession()) return renderCloudAccountHtml();
    const state = ui.cloud.share;
    const client = cloudClient();
    const name = current.profile.name.trim() || '未命名角色';
    const cls = current.profile.cls || '';
    const lvl = parseLevel(current.profile.level);
    const remembered = client ? client.getRememberedShare(current.id) : '';
    const busy = state.busy;
    const result = state.result;
    let sharesHtml = '';
    if (state.mySharesLoading) sharesHtml = `<div class="cloud-empty">正在读取我的云端分享…</div>`;
    else if (state.mySharesError) sharesHtml = `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(state.mySharesError)}</span></div>`;
    else if (state.myShares.length) {
      sharesHtml = `<div class="cloud-share-list">${state.myShares.map(share => {
        const stamp = share.updatedAt ? formatWhen(Date.parse(share.updatedAt)) : '';
        const meta = [share.profession || '', share.level ? 'Lv.' + share.level : '', share.authorName || '', stamp ? '更新于 ' + stamp : ''].filter(Boolean).join(' · ');
        return `<div class="cloud-share-row">
          <span class="cloud-share-code-badge">${esc(share.code)}</span>
          <div class="cloud-share-row-main"><strong>${esc(share.name || '未命名角色')}</strong><small>${esc(meta)}</small></div>
          <div class="cloud-share-row-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-action="cloud-copy-code" data-code="${esc(share.code)}">${icon('copy')}${esc(uiLabel('UI-CLOUD-COPY-CODE', '复制分享码'))}</button>
            <button type="button" class="btn btn-ghost btn-sm" data-action="cloud-copy-link" data-code="${esc(share.code)}">${icon('copy')}${esc(uiLabel('UI-CLOUD-COPY-LINK', '复制链接'))}</button>
            <button type="button" class="btn btn-soft btn-sm" data-action="cloud-import-share" data-code="${esc(share.code)}">${icon('download')}${esc(uiLabel('UI-CLOUD-IMPORT-BUTTON', '分享码导入'))}</button>
            <button type="button" class="btn btn-danger btn-sm" data-action="cloud-delete-share" data-code="${esc(share.code)}">${icon('trash')}${esc(uiLabel('UI-WS-DELETE', '删除'))}</button>
          </div>
        </div>`;
      }).join('')}</div>`;
    } else {
      sharesHtml = `<div class="cloud-empty">还没有云端分享。上传当前角色卡即可生成 6 位分享码与只读网页链接。</div>`;
    }
    return `<div class="modal-card cloud-card">
      <div class="modal-head"><div><p class="eyebrow">CLOUD SHARE</p><h2>${icon('share')}${esc(uiLabel('UI-CLOUD-SHARE-TITLE', '分享到云端'))}</h2><p>${esc(uiCopyLine('CLOUD-02', 0))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="cloud-share-char"><div class="char-avatar ${current.profile && current.profile.avatarImageId ? 'has-avatar-img' : ''}">${renderAvatarContent(current, name)}</div><div><strong>${esc(name)}</strong><small>${esc([cls || '尚未选择职业', lvl ? 'Lv.' + lvl : '未定级', `技能 ${current.skills.length} 项`, `行囊 ${current.inventory.backpack.length + current.inventory.warehouse.length} 件`].join(' · '))}</small></div></div>
        <label class="cloud-check"><input type="checkbox" id="cloudShareIncludeGallery" ${state.includeGallery ? 'checked' : ''}><span>${esc(uiLabel('UI-CLOUD-INCLUDE-GALLERY', '附带外貌立绘（最多 3 张，已自动压缩）'))}</span></label>
        ${remembered ? `<div class="cloud-share-mode"><label class="cloud-radio"><input type="radio" name="cloudShareMode" value="overwrite" ${state.replaceExisting ? 'checked' : ''}><span>${esc(uiLabel('UI-CLOUD-OVERWRITE-CODE', '覆盖更新原分享码'))} <code>${esc(remembered)}</code></span></label><label class="cloud-radio"><input type="radio" name="cloudShareMode" value="new" ${!state.replaceExisting ? 'checked' : ''}><span>${esc(uiLabel('UI-CLOUD-NEW-CODE', '生成新分享码'))}</span></label></div>` : ''}
        ${state.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(state.error)}</span></div>` : ''}
        <button type="button" class="btn btn-primary" data-action="cloud-share-submit" ${busy ? 'disabled' : ''}>${icon('upload')}${esc(busy ? '正在上传角色卡…' : uiLabel('UI-CLOUD-SHARE-SUBMIT', '上传并生成分享码'))}</button>
        ${result ? `<div class="cloud-share-result"><p class="panel-kicker">SHARE CODE</p><div class="big-share-code">${esc(result.code)}</div><div class="cloud-share-link">${icon('info')}<code>${esc(result.url)}</code></div><div class="cloud-result-actions"><button type="button" class="btn btn-primary btn-sm" data-action="cloud-copy-code" data-code="${esc(result.code)}">${icon('copy')}${esc(uiLabel('UI-CLOUD-COPY-CODE', '复制分享码'))}</button><button type="button" class="btn btn-soft btn-sm" data-action="cloud-copy-link" data-code="${esc(result.code)}">${icon('copy')}${esc(uiLabel('UI-CLOUD-COPY-LINK', '复制链接'))}</button><button type="button" class="btn btn-ghost btn-sm" data-action="roster-goto">${icon('relations')}${esc(uiLabel('UI-ROSTER-GOTO', '前往角色一览'))}</button></div></div>` : ''}
        <div class="cloud-note">${icon('info')}<span>${esc(uiCopyLine('CLOUD-02', 1))}</span></div>
        <section class="cloud-section"><div class="cloud-section-head"><h3>${esc(uiLabel('UI-CLOUD-MY-SHARES', '我的云端分享'))}</h3><button type="button" class="btn btn-ghost btn-sm" data-action="cloud-refresh-shares">${icon('search')}${esc(uiLabel('UI-CLOUD-REFRESH-SHARES', '刷新'))}</button></div>${sharesHtml}</section>
      </div>
    </div>`;
  }

  async function compressCloudDataUrl(dataUrl, maxBytes) {
    if (typeof dataUrl !== 'string' || !/^data:image\/(?:png|jpe?g|webp|gif);base64,/i.test(dataUrl)) throw new Error('不支持的图片格式');
    if (dataUrl.length <= maxBytes) return dataUrl;
    const img = await loadImageFromSource(dataUrl);
    const naturalW = img.naturalWidth || 1;
    const naturalH = img.naturalHeight || 1;
    let scale = Math.min(1, 1080 / Math.max(naturalW, naturalH));
    for (let attempt = 0; attempt < 9; attempt += 1) {
      const width = Math.max(1, Math.round(naturalW * scale));
      const height = Math.max(1, Math.round(naturalH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('浏览器无法处理这张图片');
      ctx.fillStyle = '#f4f0e4';
      ctx.fillRect(0, 0, width, height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, width, height);
      const qualities = [0.84, 0.72, 0.6, 0.48, 0.38, 0.28];
      for (const quality of qualities) {
        let candidate = '';
        try { candidate = canvasToBestDataUrl(canvas, quality); } catch (error) { candidate = ''; }
        if (!candidate) continue;
        if (candidate.length <= maxBytes) return candidate;
      }
      scale *= 0.72;
    }
    return '';
  }

  async function collectSharePayload({ includeGallery }) {
    const char = current;
    const saved = await flushSave();
    if (!saved) throw new Error('当前角色尚未保存成功，暂时无法分享。');
    const name = char.profile.name.trim() || '未命名角色';
    const payload = {
      name,
      profession: char.profile.cls || '',
      level: parseLevel(char.profile.level) || 1,
      summary: {
        cls: char.profile.cls || '',
        subclass: char.profile.subclass || '',
        origin: char.profile.origin || '',
        race: char.profile.race || '',
        level: parseLevel(char.profile.level) || 1,
        skills: Array.isArray(char.skills) ? char.skills.length : 0,
      },
      card: stripMediaMetaForImport(clone(char)),
    };
    if (includeGallery) {
      try {
        const media = await apiRequest(`/characters/${encodeURIComponent(char.id)}/images`);
        const images = media && Array.isArray(media.images) ? media.images.filter(img => img && typeof img.dataUrl === 'string' && img.dataUrl) : [];
        const gallery = [];
        for (const img of images.slice(0, 3)) {
          try {
            const compressed = await compressCloudDataUrl(img.dataUrl, 650 * 1024);
            if (compressed) gallery.push(compressed);
          } catch (error) { /* 跳过无法处理的立绘 */ }
        }
        if (gallery.length) payload.gallery = gallery;
        if (media && media.avatar && typeof media.avatar.dataUrl === 'string' && media.avatar.dataUrl) {
          try {
            const compressedAvatar = await compressCloudDataUrl(media.avatar.dataUrl, 150 * 1024);
            if (compressedAvatar) payload.avatarDataUrl = compressedAvatar;
          } catch (error) { /* 跳过无法处理头像 */ }
        }
      } catch (error) { /* 读取本机图片失败时按无图分享 */ }
    }
    return payload;
  }

  async function submitCloudShare() {
    const state = ui.cloud.share;
    if (state.busy) return;
    const client = cloudClient();
    if (!client) return;
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const checkbox = $('#cloudShareIncludeGallery');
    if (checkbox) state.includeGallery = checkbox.checked;
    const modeInputs = $$('input[name="cloudShareMode"]');
    if (modeInputs.length) state.replaceExisting = modeInputs.some(el => el.checked && el.value === 'overwrite');
    const targetId = state.targetCharId || current.id;
    const remembered = client.getRememberedShare(targetId);
    state.busy = true;
    state.error = '';
    renderCloudDialog();
    try {
      const payload = await collectSharePayload({ includeGallery: state.includeGallery });
      let response;
      const overwrite = Boolean(remembered && state.replaceExisting);
      try {
        response = overwrite ? await client.updateShare(remembered, payload) : await client.publishShare(payload);
      } catch (error) {
        if (overwrite && error && error.status === 404) response = await client.publishShare(payload);
        else throw error;
      }
      const share = response && response.share ? response.share : response;
      const code = share && share.code ? share.code : remembered;
      if (!code) throw new Error('云端没有返回分享码，请稍后重试。');
      client.rememberShare(targetId, code);
      ui.roster.loaded = false;
      ui.roster.error = '';
      state.result = { code, url: client.sharePageUrl(code), name: (share && share.name) || payload.name, updatedAt: share && share.updatedAt };
      state.busy = false;
      toast(overwrite || (response && response.created === false) ? `已更新云端分享 ${code}` : `已生成云端分享码 ${code}`, 'success', 3600);
      await loadMyShares();
    } catch (error) {
      state.busy = false;
      state.error = cloudErrorMessage(error, '分享失败，请稍后重试。');
      toast('分享到云端失败：' + state.error, 'error', 5200);
    } finally {
      if (ui.cloud.dialog === 'share') renderCloudDialog();
    }
  }

  async function deleteCloudShare(code) {
    const client = cloudClient();
    if (!client || !code) return;
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const ok = await confirmAction({ title: '撤回这张云端分享？', text: `分享码 ${code} 撤回后将无法再通过链接打开。`, confirmLabel: '撤回分享' });
    if (!ok) return;
    try {
      await client.deleteShare(code);
      const state = ui.cloud.share;
      state.myShares = state.myShares.filter(share => share.code !== code);
      if (state.result && state.result.code === code) state.result = null;
      if (state.targetCharId && client.getRememberedShare(state.targetCharId) === code) client.forgetShare(state.targetCharId);
      if (client.getRememberedShare(current.id) === code) client.forgetShare(current.id);
      ui.roster.loaded = false;
      toast(`已撤回云端分享 ${code}`, 'success', 3000);
      if (ui.cloud.dialog === 'share') renderCloudDialog();
    } catch (error) {
      toast('撤回分享失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 4800);
    }
  }

  function renderCloudImportHtml() {
    const state = ui.cloud.import;
    return `<div class="modal-card cloud-card cloud-import-card">
      <div class="modal-head"><div><p class="eyebrow">SHARE CODE IMPORT</p><h2>${icon('download')}${esc(uiLabel('UI-CLOUD-IMPORT-TITLE', '分享码导入'))}</h2><p>${esc(uiCopyLine('CLOUD-03', 0))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="cloud-import-row"><input id="cloudShareCodeInput" class="input cloud-code-input" type="text" maxlength="200" placeholder="输入 6 位分享码或粘贴完整链接" value="${esc(state.code || '')}" aria-label="6 位分享码或分享链接" autocomplete="off" spellcheck="false"><button type="button" class="btn btn-primary" data-action="cloud-import-submit" ${state.busy ? 'disabled' : ''}>${icon('download')}${esc(state.busy ? '正在读取分享卡…' : uiLabel('UI-CLOUD-IMPORT-SUBMIT', '导入这张角色卡'))}</button></div>
        ${state.error ? `<div class="cloud-error" role="alert" style="margin-top:11px">${icon('info')}<span>${esc(state.error)}</span></div>` : ''}
        <div class="cloud-note">${icon('info')}<span>${esc(uiCopyLine('CLOUD-03', 1))}</span></div>
      </div>
    </div>`;
  }

  async function importSharedCard(codeInput) {
    const client = cloudClient();
    if (!client) { ui.cloud.import.error = '云端客户端模块未加载。'; renderCloudDialog(); return; }
    const state = ui.cloud.import;
    if (state.busy) return;
    const code = client.extractShareCode(codeInput);
    if (!code) {
      state.error = '请输入 6 位分享码，或粘贴完整的分享链接。';
      if (ui.cloud.dialog === 'import') renderCloudDialog();
      toast(state.error, 'error', 4200);
      return;
    }
    state.code = code;
    state.busy = true;
    state.error = '';
    if (ui.cloud.dialog === 'import') renderCloudDialog();
    try {
      const data = await client.getSharedCard(code);
      const share = data && data.share ? data.share : data;
      if (!share || !share.card || typeof share.card !== 'object' || Array.isArray(share.card)) throw new Error('云端分享卡内容不完整。');
      const raw = share.card;
      if (!raw.profile || typeof raw.profile !== 'object' || !Array.isArray(raw.skills)) throw new Error('云端分享卡不是可识别的角色卡结构。');
      const legacyCount = raw.skills.filter(v => !v || typeof v !== 'object' || !getSkillProfession(v.professionCode)).length;
      if (legacyCount) throw new Error(`这张云端角色卡含有 ${legacyCount} 项旧版自由格式技能，暂时无法导入。`);
      let imported = normalizeCharacter(stripMediaMetaForImport(raw));
      imported.id = uid('char');
      imported.createdAt = Date.now();
      imported.updatedAt = Date.now();
      const saved = await flushSave();
      if (!saved) throw new Error('当前角色尚未保存成功，暂时无法导入云端角色卡。');
      const response = await apiRequest('/characters', { method: 'POST', body: { character: imported } });
      imported = normalizeCharacter(response.character);
      serverRevisions.set(imported.id, response.revision);
      RUNTIME.lastSavedAt = response.updatedAt || Date.now();
      store.characters.push(imported);
      current = imported;
      ui.boostSelectedAttrs = [];
      ui.revealedCustomResources = [];
      ui.starterGearExpanded = false;
      resetMobileViewState();
      store.activeId = imported.id;
      rememberActiveId();
      ui.selectedSkillId = null; ui.skillQuery = ''; ui.skillFilter = 'all'; ui.selectedAttr = 'strength'; ui.statEditor = null; ui.ledgerEditor = null; ui.selectedMarkerId = null; ui.markerDialog = null; ui.itemEditor = null;
      setSaveState('saved');
      let restoredImages = 0;
      let restoredAvatar = false;
      const mediaErrors = [];
      const newCharId = imported.id;
      let firstImageId = '';
      const gallery = Array.isArray(share.gallery) ? share.gallery.filter(value => typeof value === 'string' && /^data:image\//i.test(value)) : [];
      for (const dataUrl of gallery) {
        try {
          const imageResponse = await apiRequest(`/characters/${encodeURIComponent(newCharId)}/images`, {
            method: 'POST',
            body: { dataUrl, label: '云端立绘', width: 0, height: 0 },
          });
          applyCharacterMediaResult(imageResponse);
          const imageId = imageResponse && imageResponse.image && imageResponse.image.id ? imageResponse.image.id : '';
          if (!firstImageId) firstImageId = imageId;
          restoredImages += 1;
        } catch (error) {
          mediaErrors.push(`立绘恢复失败：${error && error.message ? error.message : '未知错误'}`);
        }
      }
      const avatarDataUrl = typeof share.avatarDataUrl === 'string' && /^data:image\//i.test(share.avatarDataUrl) ? share.avatarDataUrl : '';
      if (avatarDataUrl) {
        try {
          if (!firstImageId) {
            const imageResponse = await apiRequest(`/characters/${encodeURIComponent(newCharId)}/images`, {
              method: 'POST',
              body: { dataUrl: avatarDataUrl, label: '云端头像', width: 0, height: 0 },
            });
            applyCharacterMediaResult(imageResponse);
            firstImageId = imageResponse && imageResponse.image && imageResponse.image.id ? imageResponse.image.id : '';
            if (firstImageId) restoredImages += 1;
          }
          if (!firstImageId) throw new Error('头像图片没有成功写入本机');
          const avatarResponse = await apiRequest(`/characters/${encodeURIComponent(newCharId)}/avatar`, {
            method: 'PUT',
            body: { imageId: firstImageId, avatarDataUrl },
          });
          applyCharacterMediaResult(avatarResponse);
          restoredAvatar = true;
        } catch (error) {
          mediaErrors.push(`头像恢复失败：${error && error.message ? error.message : '未知错误'}`);
        }
      }
      current = store.characters.find(c => c.id === imported.id) || current;
      updateChrome();
      updateCloudChrome();
      const charDialog = $('#charDialog');
      if (charDialog && charDialog.open) charDialog.close();
      const dialog = $('#cloudDialog');
      if (dialog && dialog.open) dialog.close('imported');
      state.busy = false;
      state.error = '';
      state.code = '';
      const restoredParts = [];
      if (restoredImages) restoredParts.push(`${restoredImages} 张立绘`);
      if (restoredAvatar) restoredParts.push('头像');
      go('overview');
      toast(`已导入云端角色「${imported.profile.name.trim() || '未命名角色'}」${restoredParts.length ? '，并恢复 ' + restoredParts.join('、') : ''}`, 'success', 4600);
      if (mediaErrors.length) toast(`部分外貌数据未恢复：${mediaErrors.slice(0, 2).join('；')}`, 'error', 5600);
    } catch (error) {
      state.busy = false;
      state.error = cloudErrorMessage(error, '导入失败，请稍后重试。');
      if (ui.cloud.dialog === 'import') renderCloudDialog();
      toast('云端分享码导入失败：' + state.error, 'error', 5200);
    }
  }

  // ---------- Workshop ----------

  let workshopSearchDebounce = null;

  function handleWorkshopSearchInput(value) {
    const ws = ui.cloud.workshop;
    ws.q = String(value || '');
    if (workshopSearchDebounce) clearTimeout(workshopSearchDebounce);
    workshopSearchDebounce = setTimeout(() => {
      workshopSearchDebounce = null;
      if (activeRoute !== 'workshop') return;
      const currentInput = $('#workshopSearch');
      ws.q = currentInput ? currentInput.value : ws.q;
      ws.loaded = false;
      loadWorkshop(true);
    }, 280);
  }

  function renderWorkshopKeepSearchFocus() {
    if (activeRoute !== 'workshop') return;
    const active = document.activeElement;
    const hadFocus = Boolean(active && active.id === 'workshopSearch');
    const selection = hadFocus && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    renderRoute({ keepScroll: true });
    if (hadFocus) {
      requestAnimationFrame(() => {
        const input = $('#workshopSearch');
        if (!input) return;
        input.focus();
        if (selection !== null) { try { input.setSelectionRange(selection, selection); } catch (error) { /* ignore */ } }
      });
    }
  }

  async function loadWorkshop(force = false) {
    const ws = ui.cloud.workshop;
    if (ws.loading) return;
    if (ws.loaded && !force) return;
    const client = cloudClient();
    if (!client) { ws.error = '云端客户端模块未加载，暂时无法读取创意工坊。'; ws.loaded = false; return; }
    if (ws.mine && !cloudSession()) {
      ws.mine = false;
    }
    ws.loading = true;
    ws.error = '';
    ws.loaded = false;
    renderWorkshopKeepSearchFocus();
    try {
      const params = { limit: 60, offset: 0, q: ws.q || '' };
      if (ws.mine) params.mine = true;
      if (ws.kind !== 'all') params.kind = ws.kind;
      if (ws.profession !== 'all' && (ws.kind === 'skill' || ws.kind === 'all')) params.profession = ws.profession;
      const data = await client.listWorkshop(params);
      const items = data && Array.isArray(data.items) ? data.items : [];
      const own = {};
      if (ws.mine) {
        items.forEach(item => { if (item && item.id) own[item.id] = true; });
      } else if (cloudSession()) {
        try {
          const mineData = await client.listWorkshop({ mine: true, limit: 100, offset: 0 });
          const mineItems = mineData && Array.isArray(mineData.items) ? mineData.items : [];
          mineItems.forEach(item => { if (item && item.id) own[item.id] = true; });
        } catch (error) { /* 未登录或网络失败时不影响公开列表 */ }
      }
      ws.items = items;
      ws.total = Number(data && data.total) || items.length;
      ws.ownIds = own;
      ws.loaded = true;
    } catch (error) {
      ws.error = cloudErrorMessage(error, '暂时读不到创意工坊，请稍后重试。');
      ws.items = [];
      ws.total = 0;
      ws.loaded = false;
    } finally {
      ws.loading = false;
      renderWorkshopKeepSearchFocus();
    }
  }

  function workshopSourceList(kind) {
    if (kind === 'skill') {
      return (Array.isArray(current.skills) ? current.skills : []).map(skill => ({
        key: 'skill:' + skill.id,
        label: (String(skill.name || '').trim() || '未命名技能'),
      }));
    }
    if (kind === 'item') {
      const out = [];
      ['backpack', 'warehouse'].forEach(location => {
        const list = current.inventory && Array.isArray(current.inventory[location]) ? current.inventory[location] : [];
        list.forEach(item => {
          out.push({
            key: 'item:' + location + ':' + item.id,
            label: (location === 'backpack' ? '背包 · ' : '仓库 · ') + (String(item.name || '').trim() || '未命名物品'),
          });
        });
      });
      return out;
    }
    return (Array.isArray(current.itemFormats) ? current.itemFormats : []).map(fmt => ({
      key: 'format:' + fmt.id,
      label: (String(fmt.name || '').trim() || '未命名格式'),
    }));
  }

  function renderWorkshopSourceOptions(kind, selected) {
    const list = workshopSourceList(kind);
    if (!list.length) return `<option value="">暂无可发布的内容</option>`;
    return list.map(entry => `<option value="${esc(entry.key)}" ${entry.key === selected ? 'selected' : ''}>${esc(entry.label)}</option>`).join('');
  }

  function workshopKindLabel(kind) {
    if (kind === 'item') return uiLabel('UI-WS-KIND-ITEM', '物品');
    if (kind === 'item_format') return uiLabel('UI-WS-KIND-FORMAT', '物品格式');
    return uiLabel('UI-WS-KIND-SKILL', '技能');
  }

  function buildWorkshopDraftFromSkill(skill) {
    const def = getSkillProfession(skill.professionCode);
    const name = String(skill.name || '').trim();
    let summary = '';
    if (def) {
      for (const role of ['description', 'effect']) {
        if (summary) break;
        const field = def.fields.find(item => item.role === role);
        const value = field ? String((skill.fields && skill.fields[field.key]) || '').trim() : '';
        if (value) summary = value;
      }
      if (!summary) {
        const first = def.fields.map(field => String((skill.fields && skill.fields[field.key]) || '').trim()).find(Boolean);
        if (first) summary = first;
      }
    }
    if (!summary) summary = String(skill.notes || '').trim();
    const tags = def ? [def.name, def.skillType].filter(Boolean).join(', ') : '';
    return {
      kind: 'skill',
      title: name || (def ? `${def.name}${def.skillType || ''}技能` : '自制技能'),
      summary: summary.slice(0, 600),
      tags,
      professionCode: skill.professionCode || '',
      payload: { skill: clone(skill) },
      sourceLabel: '技能列表 · ' + (name || '未命名技能'),
      locked: true,
    };
  }

  function buildWorkshopDraftFromItem(item) {
    const name = String(item.name || '').trim();
    const summary = [String(item.summary || '').trim(), String(item.effect || '').trim()].filter(Boolean).join(' ').trim() || String(item.description || '').trim();
    const tags = [item.quality, item.type].map(value => String(value || '').trim()).filter(Boolean).join(', ');
    return {
      kind: 'item',
      title: name || '自制物品',
      summary: summary.slice(0, 600),
      tags,
      professionCode: '',
      payload: { item: clone(item) },
      sourceLabel: '行囊账本 · ' + (name || '未命名物品'),
      locked: true,
    };
  }

  function buildWorkshopDraftFromFormat(fmt) {
    const fields = Array.isArray(fmt.fields) ? fmt.fields.map(value => String(value || '')).filter(Boolean) : [];
    return {
      kind: 'item_format',
      title: String(fmt.name || '').trim() || '自定义物品格式',
      summary: `自定义物品格式 · ${fields.length} 栏：${fields.join('、')}`.slice(0, 600),
      tags: '物品格式',
      professionCode: '',
      payload: { format: clone(fmt) },
      sourceLabel: '物品格式管理 · ' + (String(fmt.name || '').trim() || '未命名格式'),
      locked: true,
    };
  }

  function applyWorkshopDraftFromSource(kind, sourceKey) {
    const state = ui.cloud.publish;
    if (!state) return;
    let draft = null;
    if (kind === 'skill') {
      const id = String(sourceKey || '').replace(/^skill:/, '');
      const skill = (current.skills || []).find(item => item.id === id);
      if (skill) draft = buildWorkshopDraftFromSkill(skill);
    } else if (kind === 'item') {
      const parts = String(sourceKey || '').split(':');
      const location = parts[0] === 'warehouse' ? 'warehouse' : 'backpack';
      const id = parts.slice(1).join(':');
      const ref = getInventoryItemRef(location, id);
      if (ref) draft = buildWorkshopDraftFromItem(ref.item);
    } else if (kind === 'item_format') {
      const id = String(sourceKey || '').replace(/^format:/, '');
      const fmt = (current.itemFormats || []).find(item => item.id === id);
      if (fmt) draft = buildWorkshopDraftFromFormat(fmt);
    }
    if (draft) {
      state.kind = draft.kind;
      state.sourceKey = sourceKey || '';
      state.title = draft.title;
      state.summary = draft.summary;
      state.tags = draft.tags;
      state.professionCode = draft.professionCode;
      state.payload = draft.payload;
      state.sourceLabel = draft.sourceLabel;
      state.locked = false;
      state.error = '';
    } else {
      state.kind = kind === 'item' || kind === 'item_format' ? kind : 'skill';
      state.sourceKey = '';
      state.title = '';
      state.summary = '';
      state.tags = '';
      state.professionCode = '';
      state.payload = null;
      state.sourceLabel = '';
    }
  }

  function applyWorkshopKindSelection(kind) {
    const state = ui.cloud.publish;
    if (!state) return;
    const normalized = kind === 'item' || kind === 'item_format' ? kind : 'skill';
    const list = workshopSourceList(normalized);
    applyWorkshopDraftFromSource(normalized, list.length ? list[0].key : '');
  }

  function openCloudPublishDialog(draft) {
    const state = {
      editingId: draft && draft.editingId ? draft.editingId : null,
      kind: draft && (draft.kind === 'item' || draft.kind === 'item_format') ? draft.kind : 'skill',
      title: draft && draft.title ? String(draft.title) : '',
      summary: draft && draft.summary ? String(draft.summary) : '',
      tags: draft && draft.tags ? String(draft.tags) : '',
      professionCode: draft && draft.professionCode ? String(draft.professionCode) : '',
      payload: draft && draft.payload ? draft.payload : null,
      sourceKey: draft && draft.sourceKey ? draft.sourceKey : '',
      sourceLabel: draft && draft.sourceLabel ? draft.sourceLabel : '',
      locked: Boolean(draft && draft.locked),
      error: '',
      busy: false,
    };
    ui.cloud.publish = state;
    if (!state.locked && !state.payload) {
      const list = workshopSourceList(state.kind);
      if (list.length) applyWorkshopDraftFromSource(state.kind, list[0].key);
    }
    openCloudDialogView('publish');
  }

  async function openWorkshopPublishBlank() {
    if (!cloudSession()) {
      ui.cloud.pendingPublish = { draft: null };
      ui.cloud.afterLogin = 'publish';
      openCloudAccountModal('login');
      toast('请先登录云端账号，再发布到创意工坊。', 'error', 4200);
      return;
    }
    if (!RUNTIME.ready) { toast('角色卡后端尚未连接，暂时无法发布。', 'error', 4200); return; }
    let kind = 'skill';
    if (!workshopSourceList('skill').length) {
      if (workshopSourceList('item').length) kind = 'item';
      else if (workshopSourceList('item_format').length) kind = 'item_format';
    }
    const list = workshopSourceList(kind);
    openCloudPublishDialog({ kind, sourceKey: list.length ? list[0].key : '', locked: false });
    if (!list.length) {
      const state = ui.cloud.publish;
      if (state) { state.sourceLabel = '当前角色还没有可发布的内容'; renderCloudDialog(); }
    }
  }

  async function quickSendWorkshop(kind, sourceRef) {
    if (!RUNTIME.ready) { toast('角色卡后端尚未连接，暂时无法发布。', 'error', 4200); return; }
    let draft = null;
    if (kind === 'skill') {
      let skill = (current.skills || []).find(item => item.id === sourceRef);
      if (!skill) {
        const row = getUnifiedSpellRows(current).find(item => item.id === sourceRef);
        skill = row ? row.skill : null;
      }
      if (!skill) { toast('没有找到这项技能。', 'error', 3600); return; }
      draft = buildWorkshopDraftFromSkill(skill);
    } else if (kind === 'item') {
      const parts = String(sourceRef || '').split(':');
      const location = parts[0] === 'warehouse' ? 'warehouse' : 'backpack';
      const id = parts.slice(1).join(':');
      const ref = getInventoryItemRef(location, id);
      if (!ref) { toast('没有找到这件物品。', 'error', 3600); return; }
      draft = buildWorkshopDraftFromItem(ref.item);
    } else {
      const fmt = (current.itemFormats || []).find(item => item.id === sourceRef);
      if (!fmt) { toast('没有找到这个自定义格式。', 'error', 3600); return; }
      draft = buildWorkshopDraftFromFormat(fmt);
    }
    if (!cloudSession()) {
      ui.cloud.pendingPublish = { draft };
      ui.cloud.afterLogin = 'publish';
      openCloudAccountModal('login');
      toast('请先登录云端账号，再发布到创意工坊。', 'error', 4200);
      return;
    }
    openCloudPublishDialog(draft);
  }

  async function openWorkshopEdit(id) {
    if (!cloudSession()) { openCloudAccountModal('login'); toast('请先登录云端账号，再编辑工坊作品。'); return; }
    const ws = ui.cloud.workshop;
    let item = ws.items.find(entry => entry.id === id) || null;
    if (!item) return;
    const client = cloudClient();
    if (!client) return;
    try {
      const data = await client.getWorkshopItem(id);
      if (data && data.item) item = data.item;
    } catch (error) {
      toast('读取工坊作品失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 4600);
      return;
    }
    const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
    openCloudPublishDialog({
      editingId: item.id,
      kind: item.kind,
      title: item.title || '',
      summary: item.summary || '',
      tags: Array.isArray(item.tags) ? item.tags.join(', ') : '',
      professionCode: item.professionCode || '',
      payload,
      locked: true,
      sourceLabel: '编辑已发布作品 · ' + (item.title || '未命名作品'),
    });
  }

  function renderCloudPublishHtml() {
    const state = ui.cloud.publish;
    if (!state) return '';
    const kind = state.kind === 'item' ? 'item' : state.kind === 'item_format' ? 'item_format' : 'skill';
    const editing = Boolean(state.editingId);
    const locked = editing || state.locked;
    const contextLabel = state.sourceLabel || (state.payload ? '已选择要发布的内容' : '请选择要发布的内容');
    return `<div class="modal-card cloud-card cloud-publish-card">
      <div class="modal-head"><div><p class="eyebrow">${editing ? 'EDIT WORKSHOP ITEM' : 'PUBLISH TO WORKSHOP'}</p><h2>${icon('upload')}${esc(editing ? uiLabel('UI-WS-PUBLISH-EDIT-TITLE', '编辑工坊作品') : uiLabel('UI-WS-PUBLISH-TITLE', '发布到创意工坊'))}</h2><p>${esc(uiCopyLine('WS-02', 0))}</p></div><button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button></div>
      <div class="modal-body">
        <div class="cloud-publish-context"><span class="workshop-kind-badge kind-${kind}">${esc(workshopKindLabel(kind))}</span><span>${esc(contextLabel)}</span></div>
        <div class="cloud-form">
          ${locked ? '' : `<div class="cloud-form-grid">
            <label class="field"><span class="field-label">${esc(uiLabel('UI-WS-KIND-LABEL', '作品类型'))}</span><select id="cloudPublishKind" class="select"><option value="skill" ${kind === 'skill' ? 'selected' : ''}>${esc(uiLabel('UI-WS-KIND-SKILL', '技能'))}</option><option value="item" ${kind === 'item' ? 'selected' : ''}>${esc(uiLabel('UI-WS-KIND-ITEM', '物品'))}</option><option value="item_format" ${kind === 'item_format' ? 'selected' : ''}>${esc(uiLabel('UI-WS-KIND-FORMAT', '物品格式'))}</option></select></label>
            <label class="field"><span class="field-label">${esc(uiLabel('UI-WS-SOURCE-LABEL', '要发布的内容'))}</span><select id="cloudPublishSource" class="select">${renderWorkshopSourceOptions(kind, state.sourceKey || '')}</select></label>
          </div>`}
          <label class="field"><span class="field-label">${esc(uiLabel('UI-WS-TITLE-LABEL', '标题'))}</span><input id="cloudPublishTitle" class="input" type="text" maxlength="100" value="${esc(state.title || '')}" placeholder="给作品起个名字"></label>
          <label class="field"><span class="field-label">${esc(uiLabel('UI-WS-SUMMARY-LABEL', '简介'))}</span><textarea id="cloudPublishSummary" class="textarea" maxlength="5000" placeholder="一句话介绍这件作品的用途或亮点">${esc(state.summary || '')}</textarea></label>
          <div class="cloud-form-grid">
            <label class="field"><span class="field-label">${esc(uiLabel('UI-WS-TAGS-LABEL', '标签（逗号分隔）'))}</span><input id="cloudPublishTags" class="input" type="text" value="${esc(state.tags || '')}" placeholder="例：火焰, 输出, 魔法师"></label>
            <label class="field"><span class="field-label">${esc(uiLabel('UI-WS-PROFESSION-LABEL', '职业（可选）'))}</span><input id="cloudPublishProfession" class="input" type="text" value="${esc(state.professionCode || '')}" placeholder="职业编码或留空"></label>
          </div>
          ${state.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(state.error)}</span></div>` : ''}
          ${state.payload ? `<details class="cloud-payload-preview"><summary>查看将提交的数据（只读）</summary><pre>${esc(JSON.stringify(state.payload, null, 2).slice(0, 4000))}</pre></details>` : `<div class="cloud-note">${icon('info')}<span>当前角色还没有可发布的内容；请先在技能列表、行囊账本或物品格式中添加内容。</span></div>`}
        </div>
      </div>
      <div class="cloud-publish-foot"><button type="button" class="btn btn-ghost" data-action="close-dialog">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button><button type="button" class="btn btn-primary" data-action="cloud-publish-submit" ${state.busy || !state.payload ? 'disabled' : ''}>${icon('upload')}${esc(state.busy ? '正在发布…' : (editing ? uiLabel('UI-WS-EDIT-SUBMIT', '保存修改') : uiLabel('UI-WS-PUBLISH-SUBMIT', '发布到工坊')))}</button></div>
    </div>`;
  }

  async function submitWorkshopPublish() {
    const state = ui.cloud.publish;
    if (!state || state.busy) return;
    const titleEl = $('#cloudPublishTitle');
    const summaryEl = $('#cloudPublishSummary');
    const tagsEl = $('#cloudPublishTags');
    const profEl = $('#cloudPublishProfession');
    if (titleEl) state.title = titleEl.value;
    if (summaryEl) state.summary = summaryEl.value;
    if (tagsEl) state.tags = tagsEl.value;
    if (profEl) state.professionCode = profEl.value;
    if (!cloudSession()) {
      openCloudAccountModal('login');
      toast('请先登录云端账号，再发布到创意工坊。', 'error', 4200);
      return;
    }
    if (!state.payload) { state.error = '请选择要发布的内容。'; renderCloudDialog(); return; }
    if (!String(state.title || '').trim()) { state.error = '请填写作品标题。'; renderCloudDialog(); return; }
    const client = cloudClient();
    if (!client) return;
    state.busy = true;
    state.error = '';
    renderCloudDialog();
    try {
      const body = {
        kind: state.kind === 'item' || state.kind === 'item_format' ? state.kind : 'skill',
        title: String(state.title || '').trim(),
        summary: String(state.summary || ''),
        tags: String(state.tags || ''),
        professionCode: String(state.professionCode || '').trim(),
        payload: state.payload,
      };
      const response = state.editingId ? await client.updateWorkshopItem(state.editingId, body) : await client.createWorkshopItem(body);
      state.busy = false;
      const dialog = $('#cloudDialog');
      if (dialog && dialog.open) dialog.close('saved');
      toast(state.editingId ? '工坊作品已更新' : '已发布到创意工坊', 'success', 3200);
      ui.cloud.workshop.loaded = false;
      if (activeRoute === 'workshop') await loadWorkshop(true); else go('workshop');
      return response;
    } catch (error) {
      state.busy = false;
      state.error = cloudErrorMessage(error, '发布失败，请稍后重试。');
      renderCloudDialog();
    }
  }

  async function deleteWorkshopOwnItem(id) {
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const ws = ui.cloud.workshop;
    const item = ws.items.find(entry => entry.id === id);
    if (!item) return;
    const ok = await confirmAction({
      title: '撤回这件工坊作品？',
      text: `「${item.title || '未命名作品'}」将从创意工坊下架，其他玩家也无法再加入。`,
      confirmLabel: '撤回作品',
    });
    if (!ok) return;
    const client = cloudClient();
    if (!client) return;
    try {
      await client.deleteWorkshopItem(id);
      ws.items = ws.items.filter(entry => entry.id !== id);
      ws.total = Math.max(0, ws.total - 1);
      toast(`已撤回工坊作品「${item.title || '未命名作品'}」`, 'success', 3200);
      if (activeRoute === 'workshop') renderRoute({ keepScroll: true });
    } catch (error) {
      toast('撤回失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 4800);
    }
  }

  function workshopPayloadBase(item) {
    const payload = item && item.payload && typeof item.payload === 'object' ? item.payload : {};
    if (payload.skill && typeof payload.skill === 'object') return payload.skill;
    if (payload.item && typeof payload.item === 'object') return payload.item;
    if (payload.format && typeof payload.format === 'object') return payload.format;
    if (payload.data && typeof payload.data === 'object') return payload.data;
    return payload;
  }

  async function addWorkshopSkillToCurrent(id) {
    const ws = ui.cloud.workshop;
    const item = ws.items.find(entry => entry.id === id);
    if (!item) return;
    if (!RUNTIME.ready) { toast('角色卡后端尚未连接，暂时无法加入工坊内容。', 'error', 4200); return; }
    const client = cloudClient();
    if (!client) return;
    try {
      const counted = await client.downloadWorkshopItem(id);
      item.downloads = Number(counted && counted.downloads) || (Number(item.downloads) || 0) + 1;
      const raw = workshopPayloadBase(item);
      const def = getSkillProfession(raw.professionCode) || SKILL_PROFESSIONS.find(profession => profession.name === raw.profession) || SKILL_PROFESSIONS.find(profession => profession.code === item.professionCode) || SKILL_PROFESSIONS.find(profession => profession.name === item.professionCode);
      if (!def) throw new Error('无法识别这件作品的技能职业，暂时不能加入。');
      const fields = {};
      def.fields.forEach(field => {
        fields[field.key] = String(raw.fields && raw.fields[field.key] !== undefined && raw.fields[field.key] !== null ? raw.fields[field.key] : (raw[field.key] !== undefined && raw[field.key] !== null ? raw[field.key] : ''));
      });
      const name = String(raw.name || item.title || '').trim() || '未命名技能';
      const skill = {
        id: uid('skill'),
        name,
        professionCode: def.code,
        fields,
        notes: String(raw.notes || ''),
        favorite: false,
        equipped: true,
      };
      if (def.code === 'yineng') skill.skillCategory = raw.skillCategory === 'exclusive' ? 'exclusive' : 'general';
      if (raw.costChoice !== undefined && raw.costChoice !== null && raw.costChoice !== '' && Number.isFinite(Number(raw.costChoice)) && Number(raw.costChoice) >= 0) skill.costChoice = Number(raw.costChoice);
      if (SKILL_TOOLS.normalizeEffectState) {
        const effectState = SKILL_TOOLS.normalizeEffectState(raw);
        if (effectState && typeof effectState === 'object') Object.keys(effectState).forEach(key => { skill[key] = effectState[key]; });
      }
      skill.equipped = autoEquipForNewSkill(current, skill);
      current.skills.push(skill);
      ui.skillQuery = '';
      ui.skillFilter = 'all';
      ui.selectedSkillId = skill.id;
      markChanged();
      const state = skillEquipState(current, skill);
      const fullNote = state.toggle && !state.active;
      toast(`已将工坊技能「${name}」加入当前角色技能表${fullNote ? '。' + uiCopyLine('SK-02', 7) : ''}`, 'success', fullNote ? 4600 : 3200);
      if (activeRoute === 'workshop') renderRoute({ keepScroll: true });
    } catch (error) {
      toast('加入工坊技能失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 5200);
    }
  }

  async function addWorkshopItemToCurrent(id, location) {
    const ws = ui.cloud.workshop;
    const item = ws.items.find(entry => entry.id === id);
    if (!item) return;
    if (!RUNTIME.ready) { toast('角色卡后端尚未连接，暂时无法加入工坊内容。', 'error', 4200); return; }
    const client = cloudClient();
    if (!client) return;
    try {
      const counted = await client.downloadWorkshopItem(id);
      item.downloads = Number(counted && counted.downloads) || (Number(item.downloads) || 0) + 1;
      const raw = workshopPayloadBase(item);
      const target = location === 'warehouse' ? 'warehouse' : 'backpack';
      const normalized = ITEM_TOOLS.normalizeInventoryItem({
        ...raw,
        id: uid('item'),
        officialItemId: '',
        name: String(raw.name || item.title || '').trim() || '未命名物品',
        sourceNote: String(raw.sourceNote || '').trim() || `创意工坊：${item.title || '未命名作品'}${item.authorName ? '（' + item.authorName + '）' : ''}`,
      }, uid);
      if (!current.inventory || typeof current.inventory !== 'object') current.inventory = { backpack: [], warehouse: [] };
      if (!Array.isArray(current.inventory[target])) current.inventory[target] = [];
      current.inventory[target].push(normalized);
      markChanged();
      toast(`已将工坊物品「${normalized.name}」放入${target === 'warehouse' ? '仓库' : '背包'}`, 'success', 3200);
      if (activeRoute === 'workshop') renderRoute({ keepScroll: true });
    } catch (error) {
      toast('加入工坊物品失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 5200);
    }
  }

  async function addWorkshopFormatToCurrent(id) {
    const ws = ui.cloud.workshop;
    const item = ws.items.find(entry => entry.id === id);
    if (!item) return;
    if (!RUNTIME.ready) { toast('角色卡后端尚未连接，暂时无法加入工坊内容。', 'error', 4200); return; }
    const client = cloudClient();
    if (!client) return;
    try {
      const counted = await client.downloadWorkshopItem(id);
      item.downloads = Number(counted && counted.downloads) || (Number(item.downloads) || 0) + 1;
      const raw = workshopPayloadBase(item);
      const fields = Array.isArray(raw.fields) ? raw.fields.map(value => String(value || '')).filter(Boolean) : (Array.isArray(raw.columns) ? raw.columns.map(value => String(value || '')).filter(Boolean) : []);
      const fmt = {
        id: uid('fmt'),
        name: String(raw.name || item.title || '自定义物品格式').trim().slice(0, 30) || '自定义物品格式',
        fields: fields.slice(0, 30),
      };
      if (!Array.isArray(current.itemFormats)) current.itemFormats = [];
      current.itemFormats.push(fmt);
      markChanged();
      toast(`已加入自定义物品格式「${fmt.name}」（${fmt.fields.length} 栏）`, 'success', 3200);
      if (activeRoute === 'workshop') renderRoute({ keepScroll: true });
    } catch (error) {
      toast('加入物品格式失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 5200);
    }
  }

  function renderWorkshop() {
    const ws = ui.cloud.workshop;
    const session = cloudSession();
    const kindLabels = {
      all: uiLabel('UI-WS-FILTER-ALL', '全部'),
      skill: uiLabel('UI-WS-FILTER-SKILL', '技能'),
      item: uiLabel('UI-WS-FILTER-ITEM', '物品'),
      item_format: uiLabel('UI-WS-FILTER-FORMAT', '物品格式'),
    };
    const kindChips = ['all', 'skill', 'item', 'item_format'].map(kind => `<button type="button" class="filter-chip ${ws.kind === kind ? 'active' : ''}" data-action="workshop-set-kind" data-kind="${kind}" aria-pressed="${ws.kind === kind}">${esc(kindLabels[kind])}</button>`).join('');
    const professionChips = [`<button type="button" class="filter-chip ${ws.profession === 'all' ? 'active' : ''}" data-action="workshop-set-profession" data-profession="all" aria-pressed="${ws.profession === 'all'}">${esc(uiLabel('UI-WS-FILTER-PROFESSION-ALL', '全部职业'))}</button>`]
      .concat(SKILL_PROFESSIONS.filter(profession => profession.name !== '白板列表').map(profession => `<button type="button" class="filter-chip ${ws.profession === profession.code ? 'active' : ''}" data-action="workshop-set-profession" data-profession="${esc(profession.code)}" aria-pressed="${ws.profession === profession.code}">${esc(profession.name)}</button>`))
      .join('');
    const actions = `<button type="button" class="btn btn-ghost" data-action="workshop-reload">${icon('search')}${esc(uiLabel('UI-WS-RELOAD', '刷新工坊'))}</button><button type="button" class="btn btn-primary" data-action="cloud-open-publish">${icon('upload')}${esc(uiLabel('UI-WS-PUBLISH', '发布新作品'))}</button>`;
    const head = pageHead(uiLabel('UI-WS-EYEBROW', 'CREATIVE WORKSHOP · 玩家创意工坊'), uiLabel('UI-WS-TITLE', '创意工坊'), 'WS-01', actions);
    const statusLine = session
      ? `<span class="chip chip-teal">${icon('cloud')}云端账号：${esc((session.user && (session.user.nickname || session.user.email)) || '已登录')}</span>`
      : `<span class="chip">${icon('cloud')}未登录云端账号</span><button type="button" class="btn-link" data-action="cloud-open-account">登录后可发布与编辑作品 →</button>`;
    let body = '';
    if (ws.error && !ws.loaded) {
      body = renderCloudStatePanel({
        variant: 'error',
        iconName: 'info',
        title: uiLabel('UI-WS-ERROR', '暂时读不到创意工坊'),
        message: ws.error,
        retryAction: 'workshop-reload',
        retryLabel: uiLabel('UI-WS-RELOAD', '刷新工坊'),
      });
    } else if ((ws.loading && !ws.loaded) || (!ws.loaded && !ws.error)) {
      body = renderCloudSkeleton('cards', 6);
    } else if (!ws.items.length) {
      body = `<div class="panel"><div class="empty-state"><div class="empty-icon">${icon('spark')}</div><p>${esc(ws.error || uiLabel('UI-WS-EMPTY', '工坊里还没有作品，来发布第一件吧。'))}</p><button type="button" class="btn btn-primary" data-action="cloud-open-publish">${icon('upload')}${esc(uiLabel('UI-WS-PUBLISH', '发布新作品'))}</button></div></div>`;
    } else {
      body = `<div class="workshop-grid">${ws.items.map(renderWorkshopCard).join('')}</div>`;
    }
    return `<section class="page page-workshop">
      ${head}
      ${renderCloudOfflineBanner('workshop-reload', '重新连接')}
      <div class="workshop-toolbar">
        <div class="workshop-search">${icon('search')}<input id="workshopSearch" type="search" value="${esc(ws.q)}" placeholder="${esc(uiLabel('UI-WS-SEARCH-PLACEHOLDER', '搜索作品标题、作者、标签或简介…'))}" aria-label="搜索创意工坊作品" autocomplete="off" spellcheck="false"></div>
      </div>
      <div class="workshop-filter-row"><span class="workshop-filter-label">${esc(uiLabel('UI-WS-KIND-LABEL', '作品类型'))}</span><div class="workshop-filter-scroll">${kindChips}<button type="button" class="filter-chip ${ws.mine ? 'active' : ''}" data-action="workshop-toggle-mine" aria-pressed="${ws.mine}">${esc(uiLabel('UI-WS-FILTER-MINE', '我发布的'))}</button></div></div>
      <div class="workshop-filter-row"><span class="workshop-filter-label">${esc(uiLabel('UI-WS-PROFESSION-LABEL', '职业（可选）'))}</span><div class="workshop-filter-scroll">${professionChips}</div></div>
      <div class="workshop-summary-bar"><span>共 <strong>${esc(String(ws.total || 0))}</strong> 件作品</span>${statusLine}</div>
      ${body}
    </section>`;
  }

  function renderWorkshopCard(item) {
    const ws = ui.cloud.workshop;
    const kind = item.kind === 'item' || item.kind === 'item_format' ? item.kind : 'skill';
    const own = Boolean(ws.ownIds && ws.ownIds[item.id]);
    const expanded = ws.expandedId === item.id;
    const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
    const base = workshopPayloadBase(item);
    const def = item.professionCode ? getSkillProfession(item.professionCode) : null;
    const metaBits = [];
    if (item.authorName) metaBits.push(String(item.authorName));
    if (item.professionCode) metaBits.push(def ? def.name : String(item.professionCode));
    if (item.updatedAt) {
      const stamp = formatWhen(Date.parse(item.updatedAt));
      if (stamp) metaBits.push('更新于 ' + stamp);
    }
    const tags = Array.isArray(item.tags) ? item.tags : [];
    let detailHtml = '';
    if (expanded) {
      const bits = [];
      if (base && typeof base === 'object') {
        const baseName = String(base.name || '').trim();
        if (baseName) bits.push(`<div class="workshop-detail-section"><b>名称：</b>${esc(baseName)}</div>`);
        const fields = base.fields && typeof base.fields === 'object' && !Array.isArray(base.fields) ? base.fields : null;
        if (fields) {
          Object.keys(fields).forEach(key => {
            const value = String(fields[key] === undefined || fields[key] === null ? '' : fields[key]).trim();
            if (value) bits.push(`<div class="workshop-detail-section"><b>${esc(key)}：</b>${esc(value.slice(0, 600))}</div>`);
          });
        }
        if (Array.isArray(base.fields)) bits.push(`<div class="workshop-detail-section"><b>栏目：</b>${esc(base.fields.join('、'))}</div>`);
        [['summary', '简介'], ['effect', '效果'], ['notes', '备注'], ['description', '说明']].forEach(([key, label]) => {
          const value = String(base[key] === undefined || base[key] === null ? '' : base[key]).trim();
          if (value) bits.push(`<div class="workshop-detail-section"><b>${label}：</b>${esc(value.slice(0, 800))}</div>`);
        });
      }
      if (!bits.length) bits.push(`<div class="workshop-detail-section">这件作品没有更多可预览的文字内容。</div>`);
      detailHtml = `<div class="workshop-detail">${bits.join('')}<details class="cloud-payload-preview"><summary>查看原始数据</summary><pre>${esc(JSON.stringify(payload, null, 2).slice(0, 4000))}</pre></details></div>`;
    }
    const actionButtons = [];
    if (kind === 'skill') actionButtons.push(`<button type="button" class="btn btn-primary btn-sm" data-action="workshop-add-skill" data-id="${esc(item.id)}">${icon('plus')}${esc(uiLabel('UI-WS-ADD-SKILL', '加入当前角色技能表'))}</button>`);
    if (kind === 'item') {
      actionButtons.push(`<button type="button" class="btn btn-primary btn-sm" data-action="workshop-add-item" data-id="${esc(item.id)}" data-location="backpack">${icon('inventory')}${esc(uiLabel('UI-WS-ADD-BACKPACK', '加入背包'))}</button>`);
      actionButtons.push(`<button type="button" class="btn btn-soft btn-sm" data-action="workshop-add-item" data-id="${esc(item.id)}" data-location="warehouse">${icon('bookmark')}${esc(uiLabel('UI-WS-ADD-WAREHOUSE', '存入仓库'))}</button>`);
    }
    if (kind === 'item_format') actionButtons.push(`<button type="button" class="btn btn-primary btn-sm" data-action="workshop-add-format" data-id="${esc(item.id)}">${icon('plus')}${esc(uiLabel('UI-WS-ADD-FORMAT', '加入我的物品格式'))}</button>`);
    if (own) {
      actionButtons.push(`<button type="button" class="btn btn-ghost btn-sm" data-action="workshop-edit" data-id="${esc(item.id)}">${icon('edit')}${esc(uiLabel('UI-WS-EDIT', '编辑'))}</button>`);
      actionButtons.push(`<button type="button" class="btn btn-danger btn-sm" data-action="workshop-delete" data-id="${esc(item.id)}">${icon('trash')}${esc(uiLabel('UI-WS-DELETE', '删除'))}</button>`);
    }
    return `<article class="workshop-card ${expanded ? 'is-expanded' : ''}">
      <div class="workshop-card-head"><div class="workshop-card-title"><h3>${esc(item.title || '未命名作品')}</h3><div class="workshop-card-meta"><span class="workshop-kind-badge kind-${kind}">${esc(workshopKindLabel(kind))}</span>${metaBits.map(bit => `<span>${esc(bit)}</span>`).join('<span>·</span>')}</div></div><button type="button" class="btn btn-ghost btn-sm" data-action="workshop-toggle-detail" data-id="${esc(item.id)}">${icon('chevron')}${esc(expanded ? uiLabel('UI-WS-COLLAPSE', '收起详情') : uiLabel('UI-WS-DETAIL', '查看详情'))}</button></div>
      ${item.summary ? `<p class="workshop-card-summary">${esc(String(item.summary).slice(0, 400))}</p>` : ''}
      ${tags.length ? `<div class="workshop-card-tags">${tags.slice(0, 8).map(tag => `<span class="chip">${esc(tag)}</span>`).join('')}</div>` : ''}
      ${detailHtml}
      <div class="workshop-card-foot"><span class="workshop-card-downloads">${icon('download')}${esc(String(Number(item.downloads) || 0))} 次下载</span><div class="workshop-card-actions">${actionButtons.join('')}</div></div>
    </article>`;
  }

  // ---------- Roster: cloud character plaza & party GM view ----------

  let rosterSearchDebounce = null;
  let partySearchDebounce = null;

  function rosterAvatarHtml(dataUrl, name, className) {
    const src = typeof dataUrl === 'string' && /^data:image\//i.test(dataUrl) ? dataUrl : '';
    const cls = className || 'roster-avatar';
    if (src) return `<span class="${cls} has-avatar-img"><img src="${esc(src)}" alt=""></span>`;
    return `<span class="${cls}"><span class="roster-avatar-fallback">${esc(firstChar(name || '旅'))}</span></span>`;
  }

  function shareProfessionName(raw) {
    const value = String(raw || '').trim();
    if (!value) return '';
    const def = SKILL_PROFESSIONS.find(profession => profession.name === value || profession.code === value);
    return def ? def.name : value;
  }

  function shareProfessionOptions() {
    const names = [];
    SKILL_PROFESSIONS.forEach(profession => {
      if (!profession || !profession.name || profession.name === '白板列表') return;
      if (!names.includes(profession.name)) names.push(profession.name);
    });
    return names;
  }

  function rosterSessionStatus() {
    const session = cloudSession();
    return session
      ? `<span class="chip chip-teal">${icon('cloud')}${esc('云端账号：' + ((session.user && (session.user.nickname || session.user.email)) || '已登录'))}</span>`
      : `<span class="chip">${icon('cloud')}未登录云端账号</span><button type="button" class="btn-link" data-action="cloud-open-account">登录云端账号 →</button>`;
  }

  function renderRosterKeepSearchFocus() {
    if (activeRoute !== 'roster') return;
    const active = document.activeElement;
    const focusIds = ['rosterSearch', 'partySearch'];
    const focusId = active && focusIds.includes(active.id) ? active.id : '';
    const selection = focusId && typeof active.selectionStart === 'number' ? active.selectionStart : null;
    renderRoute({ keepScroll: true });
    if (!focusId) return;
    requestAnimationFrame(() => {
      const input = $('#' + focusId);
      if (!input) return;
      input.focus();
      if (selection !== null) { try { input.setSelectionRange(selection, selection); } catch (error) { /* ignore */ } }
    });
  }

  function handleRosterSearchInput(value) {
    const s = ui.roster;
    s.q = String(value || '');
    if (rosterSearchDebounce) clearTimeout(rosterSearchDebounce);
    rosterSearchDebounce = setTimeout(() => {
      rosterSearchDebounce = null;
      if (activeRoute !== 'roster') return;
      const input = $('#rosterSearch');
      s.q = input ? input.value : s.q;
      loadShares(true);
    }, 280);
  }

  function handlePartySearchInput(value) {
    const p = ui.roster.parties;
    p.q = String(value || '');
    if (partySearchDebounce) clearTimeout(partySearchDebounce);
    partySearchDebounce = setTimeout(() => {
      partySearchDebounce = null;
      if (activeRoute !== 'roster' || ui.roster.selectedCode) return;
      const input = $('#partySearch');
      p.q = input ? input.value : p.q;
      loadParties(true);
    }, 280);
  }

  async function loadShares(force = false) {
    const s = ui.roster;
    if (s.loading) { if (force) s.sharesQueued = true; return; }
    if (s.loaded && !force) return;
    const client = cloudClient();
    if (!client) { s.error = '云端客户端模块未加载，暂时无法读取角色一览。'; s.loaded = false; return; }
    if (s.mine && !cloudSession()) s.mine = false;
    s.loading = true;
    s.error = '';
    s.loaded = false;
    renderRosterKeepSearchFocus();
    try {
      const params = { limit: 48, offset: 0, q: s.q || '' };
      if (s.mine) params.mine = true;
      if (s.profession && s.profession !== 'all') params.profession = s.profession;
      const data = await client.listShares(params);
      s.items = data && Array.isArray(data.items) ? data.items : [];
      s.total = Number(data && data.total) || s.items.length;
      s.loaded = true;
    } catch (error) {
      s.error = cloudErrorMessage(error, '暂时读不到角色一览，请稍后重试。');
      s.items = [];
      s.total = 0;
      s.loaded = false;
    } finally {
      s.loading = false;
      renderRosterKeepSearchFocus();
      if (s.sharesQueued) { s.sharesQueued = false; loadShares(true); }
    }
  }

  async function loadParties(force = false) {
    const p = ui.roster.parties;
    if (p.loading) { if (force) p.reloadQueued = true; return; }
    if (p.loaded && !force) return;
    const client = cloudClient();
    if (!client) { p.error = '云端客户端模块未加载，暂时无法读取跑团小队。'; p.loaded = false; return; }
    if (p.mine && !cloudSession()) p.mine = false;
    p.loading = true;
    p.error = '';
    p.loaded = false;
    if (!ui.roster.selectedCode) renderRosterKeepSearchFocus();
    try {
      const params = { limit: 48, offset: 0, q: p.q || '' };
      if (p.mine) params.mine = true;
      const data = await client.listParties(params);
      p.items = data && Array.isArray(data.items) ? data.items : [];
      p.total = Number(data && data.total) || p.items.length;
      p.loaded = true;
    } catch (error) {
      p.error = cloudErrorMessage(error, '暂时读不到跑团小队，请稍后重试。');
      p.items = [];
      p.total = 0;
      p.loaded = false;
    } finally {
      p.loading = false;
      if (activeRoute === 'roster') renderRosterKeepSearchFocus();
      if (p.reloadQueued) { p.reloadQueued = false; loadParties(true); }
    }
  }

  async function loadPartyPickerCards() {
    const s = ui.roster;
    const form = s.memberForm;
    if (!form) return;
    const client = cloudClient();
    if (!client) {
      form.cardsLoading = false;
      form.cardsError = '云端客户端模块未加载，请直接手输分享码。';
      if (activeRoute === 'roster') renderRosterKeepSearchFocus();
      return;
    }
    form.cardsLoading = true;
    form.cardsError = '';
    if (activeRoute === 'roster') renderRosterKeepSearchFocus();
    try {
      const groups = [];
      if (cloudSession()) {
        try {
          const ownData = await client.listShares({ mine: true, limit: 100, offset: 0 });
          groups.push({ items: ownData && Array.isArray(ownData.items) ? ownData.items : [], own: true });
        } catch (error) { /* 读取自己的角色失败时仍可读取公开列表 */ }
      }
      try {
        const pubData = await client.listShares({ limit: 100, offset: 0 });
        groups.push({ items: pubData && Array.isArray(pubData.items) ? pubData.items : [], own: false });
      } catch (error) {
        if (!groups.length) throw error;
      }
      const seen = {};
      const cards = [];
      groups.forEach(group => group.items.forEach(item => {
        if (!item || !item.code || seen[item.code]) return;
        seen[item.code] = true;
        cards.push({
          code: item.code,
          name: item.name || '未命名角色',
          profession: item.profession || '',
          level: item.level || 0,
          own: Boolean(group.own || item.isOwner),
        });
      }));
      cards.sort((a, b) => Number(Boolean(b.own)) - Number(Boolean(a.own)));
      if (s.memberForm !== form) return;
      form.cards = cards;
      form.cardsLoading = false;
      form.cardsError = '';
    } catch (error) {
      if (s.memberForm === form) {
        form.cardsLoading = false;
        form.cardsError = '暂时读不到云端角色列表：' + cloudErrorMessage(error, '请直接手输分享码。');
      }
    }
    if (activeRoute === 'roster') renderRosterKeepSearchFocus();
  }

  async function openPartyDetail(codeInput, { force = false } = {}) {
    const client = cloudClient();
    if (!client) { toast('云端客户端模块未加载。', 'error', 3600); return; }
    const code = client.extractPartyCode ? client.extractPartyCode(codeInput) : String(codeInput || '').trim().toUpperCase();
    if (!code) { toast('请输入 6 位小队码，或粘贴完整的小队链接。', 'error', 4200); return; }
    const s = ui.roster;
    s.tab = 'parties';
    s.selectedCode = code;
    if (!force && s.detail && s.detail.code === code) {
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
      return;
    }
    s.detail = null;
    s.detailError = '';
    s.detailLoading = true;
    s.partyForm = null;
    s.memberForm = null;
    if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    try {
      const data = await client.getParty(code);
      const party = data && data.party ? data.party : null;
      if (!party) throw new Error('云端没有返回小队数据。');
      if (s.selectedCode !== code) return;
      s.detail = party;
      s.selectedCode = party.code || code;
      s.detailError = '';
    } catch (error) {
      if (s.selectedCode !== code) return;
      s.detail = null;
      s.detailError = cloudErrorMessage(error, '暂时读不到这支小队，请稍后重试。');
    } finally {
      if (s.selectedCode === code) s.detailLoading = false;
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    }
  }

  async function submitPartyForm() {
    const client = cloudClient();
    const s = ui.roster;
    const form = s.partyForm;
    if (!client || !form || form.busy) return;
    if (!cloudSession()) { openCloudAccountModal('login'); toast('请先登录云端账号，再管理跑团小队。', 'error', 4200); return; }
    const name = String(form.name || '').trim();
    if (!name) { form.error = '请填写小队名称。'; renderRoute({ keepScroll: true }); return; }
    const editing = form.mode === 'edit';
    form.busy = true;
    form.error = '';
    renderRoute({ keepScroll: true });
    try {
      const body = { name, description: String(form.description || '').trim(), gmName: String(form.gmName || '').trim() };
      if (editing) {
        const code = s.selectedCode || (s.detail && s.detail.code) || '';
        if (!code) throw new Error('找不到要编辑的小队。');
        const data = await client.updateParty(code, body);
        const party = data && data.party ? data.party : null;
        if (party) { s.detail = party; s.selectedCode = party.code || code; }
        s.partyForm = null;
        s.parties.loaded = false;
        toast('已保存小队信息', 'success', 3000);
      } else {
        const data = await client.createParty(body);
        const party = data && data.party ? data.party : null;
        if (!party || !party.code) throw new Error('云端没有返回新建的小队。');
        s.partyForm = null;
        s.parties.loaded = false;
        s.detail = null;
        toast('已创建跑团小队 ' + party.code, 'success', 3600);
        form.busy = false;
        await openPartyDetail(party.code);
        return;
      }
    } catch (error) {
      form.error = cloudErrorMessage(error, editing ? '保存小队失败，请稍后重试。' : '创建小队失败，请稍后重试。');
      toast(form.error, 'error', 4800);
    } finally {
      form.busy = false;
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    }
  }

  async function deleteCurrentParty() {
    const client = cloudClient();
    const s = ui.roster;
    const party = s.detail;
    if (!client || !party) return;
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const code = party.code || s.selectedCode || '';
    const ok = await confirmAction({
      title: '解散这支跑团小队？',
      text: `小队「${party.name || '未命名小队'}」（${code}）将被解散；成员与云端角色卡不会被删除。`,
      confirmLabel: '解散小队',
    });
    if (!ok) return;
    try {
      await client.deleteParty(code);
      s.detail = null;
      s.selectedCode = '';
      s.detailError = '';
      s.detailLoading = false;
      s.partyForm = null;
      s.memberForm = null;
      s.joinForm = null;
      s.parties.loaded = false;
      s.parties.items = s.parties.items.filter(item => item && item.code !== code);
      s.parties.total = Math.max(0, (Number(s.parties.total) || 0) - 1);
      toast('已解散跑团小队 ' + code, 'success', 3000);
      await loadParties(true);
    } catch (error) {
      toast('解散小队失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 4800);
    }
  }

  async function submitPartyMember() {
    const client = cloudClient();
    const s = ui.roster;
    const form = s.memberForm;
    if (!client || !form || form.busy) return;
    if (!cloudSession()) { openCloudAccountModal('login'); toast('请先登录云端账号，再添加角色入队。', 'error', 4200); return; }
    const partyCode = s.selectedCode || (s.detail && s.detail.code) || '';
    if (!partyCode) { form.error = '找不到目标小队，请返回小队列表后重试。'; renderRoute({ keepScroll: true }); return; }
    const manualInput = $('#partyMemberCodeInput');
    const manual = String(manualInput ? manualInput.value : (form.manualCode || '')).trim();
    const picked = String(form.cardCode || '').trim();
    const cardCode = client.extractShareCode(manual || picked);
    if (!cardCode) {
      form.error = '请选择一张云端角色卡，或输入 6 位分享码。';
      renderRoute({ keepScroll: true });
      return;
    }
    form.busy = true;
    form.error = '';
    renderRoute({ keepScroll: true });
    try {
      const data = await client.addPartyMember(partyCode, { cardCode, roleNote: String(form.roleNote || '').trim() });
      const party = data && data.party ? data.party : null;
      if (party) { s.detail = party; s.selectedCode = party.code || partyCode; }
      s.memberForm = null;
      s.parties.loaded = false;
      s.detailError = '';
      toast('已把角色卡 ' + cardCode + ' 加入小队', 'success', 3200);
      if (!party) await openPartyDetail(partyCode, { force: true });
      else if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    } catch (error) {
      form.busy = false;
      form.error = cloudErrorMessage(error, '添加成员失败，请稍后重试。');
      toast(form.error, 'error', 4800);
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    }
  }

  async function submitJoinParty() {
    const client = cloudClient();
    const s = ui.roster;
    const form = s.joinForm;
    if (!client || !form || form.busy) return;
    if (!cloudSession()) { openCloudAccountModal('login'); toast('请先登录云端账号，再把角色卡加入小队。', 'error', 4200); return; }
    const codeInput = $('#partyJoinCodeInput');
    const rawParty = String(codeInput ? codeInput.value : (form.partyCode || '')).trim();
    const partyCode = client.extractPartyCode(rawParty);
    if (!partyCode) { form.error = '请输入 6 位小队码，或粘贴完整的小队链接。'; renderRoute({ keepScroll: true }); return; }
    const roleInput = $('#partyJoinRoleInput');
    const roleNote = String(roleInput ? roleInput.value : (form.roleNote || '')).trim();
    form.busy = true;
    form.error = '';
    renderRoute({ keepScroll: true });
    try {
      const data = await client.addPartyMember(partyCode, { cardCode: form.cardCode, roleNote });
      const party = data && data.party ? data.party : null;
      s.joinForm = null;
      s.tab = 'parties';
      s.selectedCode = partyCode;
      s.parties.loaded = false;
      if (party) { s.detail = party; s.selectedCode = party.code || partyCode; }
      toast('已把角色卡 ' + form.cardCode + ' 加入小队 ' + partyCode, 'success', 3200);
      if (!party) await openPartyDetail(partyCode, { force: true });
      else if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    } catch (error) {
      form.busy = false;
      form.error = cloudErrorMessage(error, '加入小队失败，请检查小队码后重试。');
      toast(form.error, 'error', 4800);
      if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    }
  }

  async function removePartyMember(partyCode, cardCode) {
    const client = cloudClient();
    const s = ui.roster;
    if (!client || !partyCode || !cardCode) return;
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const ok = await confirmAction({
      title: '将这张角色卡移出小队？',
      text: `分享码 ${cardCode} 会从这支小队中移除；云端角色卡本身不会被删除。`,
      confirmLabel: '移出小队',
    });
    if (!ok) return;
    try {
      const data = await client.removePartyMember(partyCode, cardCode);
      const party = data && data.party ? data.party : null;
      if (party) { s.detail = party; s.selectedCode = party.code || partyCode; }
      s.parties.loaded = false;
      toast('已把角色卡 ' + cardCode + ' 移出小队', 'success', 3000);
      if (!party) await openPartyDetail(partyCode, { force: true });
      else if (activeRoute === 'roster') renderRoute({ keepScroll: true });
    } catch (error) {
      toast('移出小队失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 4800);
    }
  }

  async function openCloudShareViewer(codeInput) {
    const client = cloudClient();
    if (!client) { toast('云端客户端模块未加载。', 'error', 3600); return; }
    const code = client.extractShareCode(codeInput) || String(codeInput || '').trim().toUpperCase();
    if (!code) { toast('分享码格式不正确。', 'error', 3600); return; }
    const dialog = $('#rosterDialog');
    ui.roster.viewer = { code, loading: true, error: '', share: null, previewIndex: -1, busy: false };
    renderRosterDialog();
    if (dialog && !dialog.open) { try { dialog.showModal(); } catch (error) { /* already open */ } }
    try {
      const data = await client.getSharedCard(code);
      const share = data && data.share ? data.share : null;
      if (!share || !share.card || typeof share.card !== 'object' || Array.isArray(share.card)) throw new Error('云端角色卡内容不完整。');
      const viewer = ui.roster.viewer;
      if (!viewer || viewer.code !== code) return;
      viewer.share = share;
      viewer.loading = false;
      viewer.error = '';
      viewer.previewIndex = -1;
      const nextViews = Number(share.views);
      if (Number.isFinite(nextViews)) {
        const listed = Array.isArray(ui.roster.items) ? ui.roster.items.find(item => item && item.code === code) : null;
        if (listed && listed.views !== nextViews) {
          listed.views = nextViews;
          if (activeRoute === 'roster' && ui.roster.tab !== 'parties') renderRoute({ keepScroll: true });
        }
        const mine = ui.cloud && ui.cloud.share && Array.isArray(ui.cloud.share.myShares)
          ? ui.cloud.share.myShares.find(item => item && item.code === code)
          : null;
        if (mine) mine.views = nextViews;
      }
    } catch (error) {
      const viewer = ui.roster.viewer;
      if (!viewer || viewer.code !== code) return;
      viewer.loading = false;
      viewer.error = cloudErrorMessage(error, '暂时读不到这张云端角色卡，请稍后重试。');
    }
    renderRosterDialog();
  }

  function openJoinPartyForm(cardCode) {
    const s = ui.roster;
    const dialog = $('#rosterDialog');
    if (dialog && dialog.open) dialog.close('dismiss');
    s.tab = 'parties';
    s.joinForm = { open: true, partyCode: s.selectedCode || '', cardCode, roleNote: '', busy: false, error: '' };
    toast('请在跑团小队页填写小队码，把这张角色卡加入小队。', 'success', 3600);
    if (activeRoute === 'roster') {
      renderRoute({ keepScroll: true });
      requestAnimationFrame(() => {
        const panel = $('#rosterJoinPanel');
        if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        const input = $('#partyJoinCodeInput');
        if (input) input.focus();
      });
    } else {
      go('roster');
    }
  }

  async function overwriteCloudShareFromViewer(code) {
    const client = cloudClient();
    if (!client || !code) return;
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const viewer = ui.roster.viewer;
    if (!viewer || viewer.code !== code || viewer.busy) return;
    const ok = await confirmAction({
      title: '用当前本地角色覆盖更新此卡？',
      text: `云端分享码 ${code} 的内容会被当前本地角色替换，原链接保持不变。`,
      confirmLabel: '覆盖更新',
      danger: false,
    });
    if (!ok) return;
    viewer.busy = true;
    renderRosterDialog();
    try {
      const payload = await collectSharePayload({ includeGallery: true });
      await client.publishShare({ ...payload, code });
      client.rememberShare(current.id, code);
      ui.roster.loaded = false;
      ui.roster.error = '';
      toast('已用当前本地角色更新云端角色卡 ' + code, 'success', 3600);
      const activeDialog = $('#rosterDialog');
      if (activeDialog && activeDialog.open) {
        await openCloudShareViewer(code);
      }
      if (ui.roster.detail && ui.roster.selectedCode) openPartyDetail(ui.roster.selectedCode, { force: true });
      else if (activeRoute === 'roster') loadShares(true);
    } catch (error) {
      const currentViewer = ui.roster.viewer;
      if (currentViewer) currentViewer.busy = false;
      renderRosterDialog();
      toast('覆盖更新失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 5200);
    }
  }

  async function deleteCloudShareFromViewer(code) {
    const client = cloudClient();
    if (!client || !code) return;
    if (!cloudSession()) { openCloudAccountModal('login'); return; }
    const ok = await confirmAction({
      title: '撤回删除这张云端角色卡？',
      text: `分享码 ${code} 撤回后将无法再通过链接打开，小队里的这张卡也会失去内容。`,
      confirmLabel: '撤回删除',
    });
    if (!ok) return;
    try {
      await client.deleteShare(code);
      const state = ui.cloud.share;
      state.myShares = state.myShares.filter(share => share.code !== code);
      if (state.result && state.result.code === code) state.result = null;
      if (state.targetCharId && client.getRememberedShare(state.targetCharId) === code) client.forgetShare(state.targetCharId);
      if (client.getRememberedShare(current.id) === code) client.forgetShare(current.id);
      ui.roster.loaded = false;
      ui.roster.error = '';
      const dialog = $('#rosterDialog');
      if (dialog && dialog.open) dialog.close('dismiss');
      toast('已撤回删除云端角色卡 ' + code, 'success', 3200);
      if (ui.roster.detail && ui.roster.selectedCode) openPartyDetail(ui.roster.selectedCode, { force: true });
      else if (activeRoute === 'roster') loadShares(true);
    } catch (error) {
      toast('撤回删除失败：' + cloudErrorMessage(error, '云端没有响应'), 'error', 4800);
    }
  }

  function renderRosterShareCard(item) {
    const name = String(item.name || '').trim() || '未命名角色';
    const lvl = Number(item.level) || 0;
    const profession = shareProfessionName(item.profession) || '尚未选择职业';
    const meta = [profession, lvl ? 'Lv.' + lvl : '未定级'].join(' · ');
    const summary = typeof item.summary === 'string' ? item.summary.trim() : '';
    return `<button type="button" class="roster-card" data-action="roster-open-share" data-code="${esc(item.code || '')}" aria-label="查看只读角色卡 ${esc(name)}">
      <span class="roster-card-head">
        ${rosterAvatarHtml(item.avatarDataUrl, name)}
        <span class="roster-card-title">
          <span class="roster-card-name">${esc(name)}</span>
          <span class="roster-card-meta">${esc(meta)}</span>
          <span class="roster-card-sub">${esc('作者 · ' + (item.authorName || '匿名旅者'))}</span>
        </span>
        ${item.isOwner ? `<span class="roster-badge-owner">${icon('check')}${esc(uiLabel('UI-ROSTER-OWNER-BADGE', '我上传的'))}</span>` : ''}
      </span>
      ${summary ? `<span class="roster-card-summary">${esc(summary.slice(0, 140))}</span>` : ''}
      <span class="roster-card-foot">
        <span class="roster-code">${esc(item.code || '')}</span>
        <span class="roster-views">${icon('star')}${esc(uiLabel('UI-ROSTER-VIEWS', '浏览 {数量}', { 数量: String(Number(item.views) || 0) }))}</span>
      </span>
      <span class="roster-card-cta">${icon('arrow')}${esc(uiLabel('UI-ROSTER-VIEW', '查看只读角色卡'))}</span>
    </button>`;
  }

  function renderRosterSharesPane() {
    const s = ui.roster;
    const allLabel = uiLabel('UI-ROSTER-FILTER-PROFESSION-ALL', '全部职业');
    const options = [`<option value="all"${s.profession === 'all' ? ' selected' : ''}>${esc(allLabel)}</option>`]
      .concat(shareProfessionOptions().map(name => `<option value="${esc(name)}"${s.profession === name ? ' selected' : ''}>${esc(name)}</option>`)).join('');
    let body = '';
    if (s.error && !s.loaded) {
      body = renderCloudStatePanel({
        variant: 'error',
        iconName: 'info',
        title: uiLabel('UI-ROSTER-ERROR', '暂时读不到角色一览'),
        message: s.error,
        retryAction: 'roster-reload',
        retryLabel: uiLabel('UI-ROSTER-RELOAD', '刷新角色一览'),
      });
    } else if (!s.loaded && !s.error) {
      body = renderCloudSkeleton('cards', 6);
    } else if (!s.items.length) {
      const filtered = Boolean(String(s.q || '').trim()) || s.profession !== 'all' || s.mine;
      body = `<div class="panel"><div class="empty-state"><div class="empty-icon">${icon('spark')}</div><p>${esc(filtered ? uiLabel('UI-ROSTER-NO-MATCH', '没有找到匹配的云端角色，换个关键词或筛选试试。') : uiLabel('UI-ROSTER-EMPTY', '云端角色广场还没有公开的角色卡。'))}</p></div></div>`;
    } else {
      body = `<div class="roster-grid">${s.items.map(renderRosterShareCard).join('')}</div>`;
    }
    return `${renderCloudOfflineBanner('roster-reload', '重新连接')}<div class="workshop-toolbar roster-toolbar">
        <div class="workshop-search">${icon('search')}<input id="rosterSearch" type="search" value="${esc(s.q)}" placeholder="${esc(uiLabel('UI-ROSTER-SEARCH-PLACEHOLDER', '搜索角色名、作者、职业或简介…'))}" aria-label="搜索云端角色" autocomplete="off" spellcheck="false"></div>
        <label class="roster-select-wrap"><span class="field-label">${esc(uiLabel('UI-ROSTER-PROFESSION-LABEL', '职业'))}</span><select id="rosterProfession" class="select roster-select" aria-label="按职业筛选云端角色">${options}</select></label>
        <button type="button" class="filter-chip ${s.mine ? 'active' : ''}" data-action="roster-toggle-mine" aria-pressed="${s.mine}">${esc(uiLabel('UI-ROSTER-TOGGLE-MINE', '只看我上传的'))}</button>
        <button type="button" class="btn btn-ghost" data-action="roster-reload">${icon('search')}${esc(uiLabel('UI-ROSTER-RELOAD', '刷新角色一览'))}</button>
      </div>
      <div class="workshop-summary-bar"><span>共 <strong>${esc(String(Number(s.total) || 0))}</strong> 张云端角色卡</span>${rosterSessionStatus()}</div>
      ${body}`;
  }

  function renderPartyCard(item) {
    const previews = Array.isArray(item.membersPreview) ? item.membersPreview : [];
    const avatars = previews.slice(0, 8).map(member => rosterAvatarHtml(member && member.avatarDataUrl, (member && member.name) || '', 'party-avatar')).join('');
    const count = Number(item.memberCount) || previews.length || 0;
    return `<article class="party-card">
      <button type="button" class="party-card-open" data-action="party-open" data-code="${esc(item.code || '')}" aria-label="进入小队 ${esc(item.name || '未命名小队')} 的 GM 视图">
        <span class="party-card-head">
          <span class="party-card-title"><strong>${esc(item.name || '未命名小队')}</strong><small>GM · ${esc(item.gmName || item.creatorName || '未署名')}</small></span>
          <span class="roster-code">${esc(item.code || '')}</span>
        </span>
        ${item.description ? `<span class="party-card-desc">${esc(String(item.description).slice(0, 160))}</span>` : ''}
        <span class="party-card-avatars">${avatars || `<span class="party-card-no-avatar">${esc(uiLabel('UI-PARTY-EMPTY-MEMBERS-SHORT', '还没有成员'))}</span>`}</span>
        <span class="party-card-foot"><span>${icon('relations')}${esc(uiLabel('UI-PARTY-MEMBER-COUNT', '{数量} 名成员', { 数量: String(count) }))}</span><span class="party-card-enter">${esc(uiLabel('UI-PARTY-OPEN-GM', '进入 GM 视图'))}${icon('arrow')}</span></span>
      </button>
    </article>`;
  }

  function renderPartyFormPanel() {
    const form = ui.roster.partyForm;
    if (!form) return '';
    const editing = form.mode === 'edit';
    return `<section class="panel party-form-panel" id="partyFormPanel">
      <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon(editing ? 'edit' : 'plus')}</span>${esc(editing ? uiLabel('UI-PARTY-FORM-EDIT-TITLE', '编辑小队信息') : uiLabel('UI-PARTY-FORM-CREATE-TITLE', '新建跑团小队'))}</h2><button type="button" class="btn btn-ghost btn-sm" data-action="party-form-cancel">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button></div>
      ${form.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(form.error)}</span></div>` : ''}
      <div class="party-form-grid">
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-NAME', '小队名称'))}</span><input id="partyFormName" class="input" type="text" maxlength="60" value="${esc(form.name || '')}" placeholder="给这支小队起个名字" autocomplete="off"></label>
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-GM-NAME', 'GM 署名'))}</span><input id="partyFormGm" class="input" type="text" maxlength="40" value="${esc(form.gmName || '')}" placeholder="GM 的名字（可选）" autocomplete="off"></label>
      </div>
      <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-DESC', '小队简介'))}</span><textarea id="partyFormDesc" class="textarea" rows="2" maxlength="300" placeholder="模组背景、集合时间或跑团约定（可选）">${esc(form.description || '')}</textarea></label>
      <div class="party-form-actions"><button type="button" class="btn btn-primary" data-action="party-form-submit" ${form.busy ? 'disabled' : ''}>${icon('check')}${esc(form.busy ? '正在保存…' : (editing ? uiLabel('UI-PARTY-SUBMIT-EDIT', '保存小队信息') : uiLabel('UI-PARTY-SUBMIT-CREATE', '创建小队')))}</button></div>
    </section>`;
  }

  function renderPartyJoinPanel() {
    const j = ui.roster.joinForm;
    if (!j || !j.open) return '';
    return `<section class="panel party-form-panel roster-join-panel" id="rosterJoinPanel">
      <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('plus')}</span>${esc(uiLabel('UI-PARTY-JOIN-TITLE', '把角色卡加入小队'))}</h2><button type="button" class="btn btn-ghost btn-sm" data-action="party-join-cancel">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button></div>
      <p class="panel-desc">${esc(uiCopyLine('ROST-04', 0))}</p>
      ${j.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(j.error)}</span></div>` : ''}
      <div class="party-form-grid">
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-JOIN-PARTY-CODE', '小队码或小队链接'))}</span><input id="partyJoinCodeInput" class="input" type="text" maxlength="200" value="${esc(j.partyCode || '')}" placeholder="输入 6 位小队码或粘贴小队链接" autocomplete="off" spellcheck="false"></label>
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-CARD-CODE', '角色分享码'))}</span><input class="input" type="text" value="${esc(j.cardCode || '')}" readonly aria-label="角色分享码"></label>
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-ROLE-NOTE', '定位备注'))}</span><input id="partyJoinRoleInput" class="input" type="text" maxlength="60" value="${esc(j.roleNote || '')}" placeholder="${esc(uiLabel('UI-PARTY-ROLE-NOTE-PLACEHOLDER', '如：前排、侦察、辅助'))}" autocomplete="off"></label>
      </div>
      <div class="party-form-actions"><button type="button" class="btn btn-primary" data-action="party-join-submit" ${j.busy ? 'disabled' : ''}>${icon('plus')}${esc(j.busy ? '正在加入小队…' : uiLabel('UI-PARTY-JOIN-SUBMIT', '确认加入小队'))}</button></div>
    </section>`;
  }

  function renderPartyMemberForm(party) {
    const form = ui.roster.memberForm;
    const cards = Array.isArray(form.cards) ? form.cards : [];
    const own = cards.filter(card => card.own);
    const others = cards.filter(card => !card.own);
    const optionHtml = card => `<option value="${esc(card.code)}"${form.cardCode === card.code ? ' selected' : ''}>${esc((card.name || '未命名角色') + ' · ' + (shareProfessionName(card.profession) || '尚未选择职业') + (card.level ? ' Lv.' + card.level : ''))}</option>`;
    let selectHtml = '';
    if (form.cardsLoading) selectHtml = `<div class="cloud-empty">正在读取可选云端角色…</div>`;
    else if (form.cardsError) selectHtml = `<div class="party-pick-warning">${esc(form.cardsError)}</div>`;
    else if (!cards.length) selectHtml = `<div class="cloud-empty">${esc(uiLabel('UI-PARTY-PICK-EMPTY', '暂无可选的云端角色，请直接手输分享码。'))}</div>`;
    else selectHtml = `<select id="partyMemberPick" class="select" aria-label="从云端角色一览选择角色"><option value="">${esc(uiLabel('UI-PARTY-PICK-PLACEHOLDER', '选择一张云端角色卡'))}</option>${own.length ? `<optgroup label="${esc(uiLabel('UI-PARTY-PICK-OWN', '我上传的云端角色'))}">${own.map(optionHtml).join('')}</optgroup>` : ''}${others.length ? `<optgroup label="${esc(uiLabel('UI-PARTY-PICK-PUBLIC', '云端角色一览'))}">${others.map(optionHtml).join('')}</optgroup>` : ''}</select>`;
    return `<section class="panel party-form-panel" id="partyMemberPanel">
      <div class="panel-title-row"><h2 class="panel-title"><span class="title-icon">${icon('plus')}</span>${esc(uiLabel('UI-PARTY-MEMBER-FORM-TITLE', '添加角色入队'))}</h2><button type="button" class="btn btn-ghost btn-sm" data-action="party-add-cancel">${esc(uiLabel('UI-BTN-CANCEL', '取消'))}</button></div>
      ${form.error ? `<div class="cloud-error" role="alert">${icon('info')}<span>${esc(form.error)}</span></div>` : ''}
      <div class="party-form-grid">
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-PICK-CARD', '从云端角色一览选择'))}</span>${selectHtml}</label>
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-MANUAL-CODE', '或手输 6 位分享码'))}</span><input id="partyMemberCodeInput" class="input" type="text" maxlength="6" value="${esc(form.manualCode || '')}" placeholder="如 ABC234" autocomplete="off" spellcheck="false" style="text-transform:uppercase;letter-spacing:.08em"></label>
        <label class="field"><span class="field-label">${esc(uiLabel('UI-PARTY-ROLE-NOTE', '定位备注'))}</span><input id="partyMemberRoleInput" class="input" type="text" maxlength="60" value="${esc(form.roleNote || '')}" placeholder="${esc(uiLabel('UI-PARTY-ROLE-NOTE-PLACEHOLDER', '如：前排、侦察、辅助'))}" autocomplete="off"></label>
      </div>
      <div class="party-form-actions"><button type="button" class="btn btn-primary" data-action="party-add-submit" ${form.busy ? 'disabled' : ''}>${icon('plus')}${esc(form.busy ? '正在添加成员…' : uiLabel('UI-PARTY-SUBMIT-MEMBER', '确认入队'))}</button></div>
    </section>`;
  }

  function renderPartyVitals(d) {
    const cells = [
      `<span class="party-vital is-hp"><small>生命</small><b>${fmt(d.hp.current)} / ${fmt(d.hp.max)}</b></span>`,
      `<span class="party-vital is-sp"><small>精神</small><b>${fmt(d.sp.current)} / ${fmt(d.sp.max)}</b></span>`,
      d.qi && d.qi.enabled
        ? `<span class="party-vital is-qi"><small>气</small><b>${fmt(d.qi.current)} / ${fmt(d.qi.max)}</b></span>`
        : `<span class="party-vital is-qi is-off"><small>气</small><b>—</b></span>`,
    ];
    return `<div class="party-vitals-row">${cells.join('')}</div>`;
  }

  function readonlyGrantedOwnerLabel(entry) {
    if (!entry) return '';
    if (entry.ownerKind === 'base') return '法术基盘底板';
    if (entry.ownerKind === 'core') {
      const owner = String(entry.ownerName || '').trim();
      return !owner || owner === '核心标志物' ? '核心标志物' : '核心标志物 · ' + owner;
    }
    if (entry.ownerKind === 'marker') {
      const owner = String(entry.ownerName || '').trim() || '未命名标志物';
      return '标志物 · ' + owner;
    }
    return '';
  }

  function readonlyGrantedStatus(entry) {
    if (!entry) return '';
    if (!entry.ownerActive) return '未装载';
    const spell = entry.grant || entry.skill;
    if (spell && spell.equipped === false) return '未装配';
    return '';
  }

  function readonlySkillFieldPairs(fields, def) {
    const source = fields && typeof fields === 'object' && !Array.isArray(fields) ? fields : {};
    const listed = def && Array.isArray(def.fields) && def.fields.length
      ? def.fields
      : MAGE_FIELD_KEYS.map(key => ({ key, label: key }));
    const out = [];
    const seen = new Set();
    listed.forEach(field => {
      const key = String(field && field.key || '').trim();
      if (!key || seen.has(key)) return;
      seen.add(key);
      const value = String(source[key] ?? '').trim();
      if (value) out.push({ key, label: String(field && field.label || key), value });
    });
    Object.keys(source).forEach(key => {
      if (seen.has(key)) return;
      const value = String(source[key] ?? '').trim();
      if (value) out.push({ key, label: key, value });
    });
    return out;
  }

  function readonlyKvHtml(pairs) {
    if (!Array.isArray(pairs) || !pairs.length) return '';
    return `<dl class="readonly-kv">${pairs.map(pair => `<div class="readonly-kv-row"><dt>${esc(pair.label)}</dt><dd>${esc(pair.value)}</dd></div>`).join('')}</dl>`;
  }

  function readonlyGrantPreview(fields, notes) {
    const preferredKeys = ['效果', '描述', '主动效果', '被动效果'];
    for (const key of preferredKeys) {
      const hit = fields.find(pair => pair.key === key);
      if (hit && hit.value) return hit.value;
    }
    const other = fields.find(pair => pair.key !== '特征');
    return (other && other.value) || notes || '';
  }

  /** 旧云端快照兜底：仅当请求方仍未迁移旧数组时使用；调用方按 id 去重。 */
  function legacyGrantedSpellEntries(card) {
    const settings = card && card.skillSettings && typeof card.skillSettings === 'object' ? card.skillSettings : {};
    const out = [];
    for (const grant of Array.isArray(settings.magicBaseSpells) ? settings.magicBaseSpells : []) {
      if (grant && typeof grant === 'object') out.push({ grant, ownerKind: 'base', ownerId: 'base', ownerName: '法术基盘底板', ownerActive: true });
    }
    const core = settings.magicCore && typeof settings.magicCore === 'object' ? settings.magicCore : null;
    if (core) {
      for (const grant of Array.isArray(core.addedSpells) ? core.addedSpells : []) {
        if (grant && typeof grant === 'object') out.push({ grant, ownerKind: 'core', ownerId: core.id, ownerName: String(core.name || '').trim() || '核心标志物', ownerActive: true });
      }
    }
    for (const marker of Array.isArray(settings.magicMarkers) ? settings.magicMarkers : []) {
      if (!marker || typeof marker !== 'object') continue;
      for (const grant of Array.isArray(marker.addedSpells) ? marker.addedSpells : []) {
        if (grant && typeof grant === 'object') out.push({ grant, ownerKind: 'marker', ownerId: marker.id, ownerName: String(marker.name || '').trim() || '未命名标志物', ownerActive: marker.equipped !== false });
      }
    }
    return out;
  }

  function readonlySkillBodyHtml(entry) {
    const tags = Array.isArray(entry.tags) ? entry.tags : [];
    const fields = Array.isArray(entry.fields) ? entry.fields : [];
    const effects = Array.isArray(entry.effects) ? entry.effects : [];
    const chipsHtml = tags.length
      ? `<div class="readonly-entry-block"><div class="readonly-entry-label">特征</div><div class="readonly-chips">${tags.map(tag => `<span class="readonly-chip">${esc(tag)}</span>`).join('')}</div></div>`
      : '';
    const kvHtml = fields.length
      ? `<div class="readonly-entry-block"><div class="readonly-entry-label">${entry.grant ? '法术栏目' : '技能栏目'}</div>${readonlyKvHtml(fields)}</div>`
      : '';
    const sourceHtml = entry.sourceLabel
      ? `<div class="readonly-entry-source"><span class="readonly-entry-label">来源</span><span>${esc(entry.sourceLabel)}</span></div>`
      : '';
    const effectsHtml = effects.length
      ? `<div class="readonly-entry-block readonly-entry-effects"><div class="readonly-entry-label">${esc(MARKER_ENHANCEMENT_LABELS.grant || '给魔法的效果')}</div>${effects.map(effect => `<div class="readonly-effect-row"><div class="readonly-effect-head">${esc(effect.label)}${effect.ownerName ? ' · ' + esc(effect.ownerName) : ''}</div>${effect.effect ? `<p class="readonly-pre">${esc(effect.effect)}</p>` : `<p class="readonly-empty-body">（尚未填写效果原文）</p>`}</div>`).join('')}</div>`
      : '';
    const notesHtml = entry.notes
      ? `<div class="readonly-entry-block"><div class="readonly-entry-label">备注</div><p class="readonly-pre">${esc(entry.notes)}</p></div>`
      : '';
    if (!chipsHtml && !kvHtml && !sourceHtml && !effectsHtml && !notesHtml) return `<p class="readonly-empty-body">暂无更多详细内容</p>`;
    return [sourceHtml, chipsHtml, kvHtml, effectsHtml, notesHtml].filter(Boolean).join('');
  }

  function renderPartyMemberCard(member) {
    const share = member && member.share && typeof member.share === 'object' ? member.share : null;
    const card = share && share.card && typeof share.card === 'object' ? share.card : null;
    const fallbackName = (share && share.name) || '云端角色不可用';
    if (!card) {
      return `<article class="party-member-card is-unavailable">
        <div class="party-member-unavailable"><strong>${esc(fallbackName)}</strong><p>这张云端角色卡已被撤回或暂时无法读取。</p>${member && member.canRemove ? `<button type="button" class="btn btn-danger btn-sm" data-action="party-remove-member" data-code="${esc(ui.roster.selectedCode || '')}" data-card-code="${esc(member.cardCode || '')}">${icon('trash')}${esc(uiLabel('UI-PARTY-REMOVE-MEMBER', '移出小队'))}</button>` : ''}</div>
      </article>`;
    }
    let derived = null;
    try { derived = computeCharacter(member.share.card); } catch (error) { derived = null; }
    if (!derived) {
      return `<article class="party-member-card is-unavailable">
        <div class="party-member-unavailable"><strong>${esc(fallbackName)}</strong><p>这张角色卡的数值暂时无法计算，可能缺少必要字段。</p></div>
      </article>`;
    }
    const profile = card.profile && typeof card.profile === 'object' ? card.profile : {};
    const name = String(profile.name || share.name || '').trim() || '未命名角色';
    const cls = String(profile.cls || share.profession || '').trim();
    const lvl = parseLevel(profile.level || share.level);
    const meta = [cls || '尚未选择职业', lvl ? 'Lv.' + lvl : '未定级'].join(' · ');
    const partySkills = Array.isArray(card.skills) ? card.skills.filter(skill => skill && typeof skill === 'object') : [];
    const partySkillEntries = partySkills.map(skill => {
      const owner = grantedSkillOwner(card, skill);
      const hint = owner
        ? [readonlyGrantedOwnerLabel({ ownerKind: owner.kind, ownerName: owner.ownerName }), readonlyGrantedStatus({ ownerActive: owner.ownerActive, skill })].filter(Boolean).join(' · ')
        : (skill.equipped === false ? uiLabel('UI-ROSTER-UNEQUIPPED', '未装配') : '');
      return {
        name: String(skill.name || '').trim() || (owner ? '未命名法术' : '未命名技能'),
        hint,
        grant: Boolean(owner),
      };
    });
    const partySkillIds = new Set(partySkills.map(skill => skill.id).filter(Boolean));
    legacyGrantedSpellEntries(card).forEach(entry => {
      const id = entry.grant && entry.grant.id;
      if (id && partySkillIds.has(id)) return;
      if (id) partySkillIds.add(id);
      partySkillEntries.push({
        name: String(entry.grant.name || '').trim() || '未命名法术',
        hint: [readonlyGrantedOwnerLabel(entry), readonlyGrantedStatus(entry)].filter(Boolean).join(' · '),
        grant: true,
      });
    });
    const partySkillTotal = partySkillEntries.length;
    const skillTags = partySkillEntries.slice(0, 7).map(entry => `<span class="party-skill-tag${entry.grant ? ' is-grant' : ''}">${esc(entry.name)}${entry.hint ? `<em>${esc(entry.hint)}</em>` : ''}</span>`).join('');
    const attrs = ATTR_DEFS.map(def => {
      const attr = derived.attrs && derived.attrs[def.key] ? derived.attrs[def.key] : { total: 0, transcendent: false };
      return `<span class="party-attr ${attr.transcendent ? 'is-transcendent' : ''}"><small>${esc(def.label)}</small><b>${fmt(attr.total)}</b>${attr.transcendent ? `<span class="transcendent-badge compact">${esc(uiLabel('UI-ROSTER-TRANSCENDENT', '超凡 · D100'))}</span>` : ''}</span>`;
    }).join('');
    const armor = derived.specials ? derived.specials.armor : 0;
    const dodge = derived.specials && derived.specials.dodge !== undefined && derived.specials.dodge !== null ? fmt(derived.specials.dodge) : '—';
    const coin = derived.resources && derived.resources.coin ? derived.resources.coin.balance : 0;
    const roleNote = String(member.roleNote || '').trim();
    const cardCode = member.cardCode || share.code || '';
    return `<article class="party-member-card">
      <div class="party-member-head">
        ${rosterAvatarHtml(share.avatarDataUrl, name, 'party-member-avatar')}
        <div class="party-member-id"><strong>${esc(name)}</strong><small>${esc(meta)}</small>${roleNote ? `<span class="party-member-role">${esc(roleNote)}</span>` : ''}</div>
        <span class="roster-code party-member-code">${esc(cardCode)}</span>
      </div>
      ${renderPartyVitals(derived)}
      <div class="party-stat-line">
        <span class="party-stat"><small>${esc(uiLabel('UI-ROSTER-ARMOR', '护甲'))}</small><b>${fmt(armor)}</b></span>
        <span class="party-stat"><small>${esc(uiLabel('UI-ROSTER-DODGE', '闪避'))}</small><b>${esc(dodge)}</b></span>
        <span class="party-stat"><small>${esc(uiLabel('UI-ROSTER-COIN', '时空币'))}</small><b>${fmt(coin)}</b></span>
      </div>
      <div class="party-attrs-mini">${attrs}</div>
      <div class="party-member-skills">
        <span class="party-member-section-label">${esc(uiLabel('UI-ROSTER-SKILLS-SHORT', '技能'))} · ${partySkillTotal}</span>
        <div class="party-skill-tags">${skillTags || `<span class="party-skill-empty">${esc(uiLabel('UI-ROSTER-NO-SKILLS', '还没有技能。'))}</span>`}</div>
        ${partySkillTotal > 7 ? `<small class="party-skill-more">还有 ${partySkillTotal - 7} 项技能，可在只读完整卡中查看。</small>` : ''}
      </div>
      <div class="party-member-actions">
        <button type="button" class="btn btn-primary btn-sm" data-action="roster-open-share" data-code="${esc(cardCode)}">${icon('scroll')}${esc(uiLabel('UI-PARTY-VIEW-FULL', '查看只读完整卡'))}</button>
        ${member.canRemove ? `<button type="button" class="btn btn-danger btn-sm" data-action="party-remove-member" data-code="${esc(ui.roster.selectedCode || '')}" data-card-code="${esc(member.cardCode || '')}">${icon('trash')}${esc(uiLabel('UI-PARTY-REMOVE-MEMBER', '移出小队'))}</button>` : ''}
      </div>
    </article>`;
  }

  function renderPartyListPane() {
    const s = ui.roster;
    const p = s.parties;
    let body = '';
    if (p.error && !p.loaded) {
      body = renderCloudStatePanel({
        variant: 'error',
        iconName: 'flag',
        title: uiLabel('UI-PARTY-ERROR', '暂时读不到跑团小队'),
        message: p.error,
        retryAction: 'party-reload',
        retryLabel: uiLabel('UI-PARTY-RELOAD', '刷新小队列表'),
      });
    } else if (!p.loaded) {
      body = renderCloudSkeleton('cards', 4);
    } else if (!p.items.length) {
      const filtered = Boolean(String(p.q || '').trim()) || p.mine;
      body = `<div class="panel"><div class="empty-state"><div class="empty-icon">${icon('flag')}</div><p>${esc(filtered ? uiLabel('UI-PARTY-NO-MATCH', '没有找到匹配的小队，换个关键词或筛选试试。') : uiLabel('UI-PARTY-EMPTY', '还没有跑团小队，创建第一支小队吧。'))}</p><button type="button" class="btn btn-primary" data-action="party-new">${icon('plus')}${esc(uiLabel('UI-PARTY-CREATE', '新建小队'))}</button></div></div>`;
    } else {
      body = `<div class="party-list-grid">${p.items.map(renderPartyCard).join('')}</div>`;
    }
    return `${renderCloudOfflineBanner('party-reload', '重新连接')}${renderPartyJoinPanel()}
      ${s.partyForm && s.partyForm.mode === 'create' ? renderPartyFormPanel() : ''}
      <div class="workshop-toolbar roster-toolbar">
        <div class="workshop-search">${icon('search')}<input id="partySearch" type="search" value="${esc(p.q)}" placeholder="${esc(uiLabel('UI-PARTY-SEARCH-PLACEHOLDER', '搜索小队名、GM、简介或小队码…'))}" aria-label="搜索跑团小队" autocomplete="off" spellcheck="false"></div>
        <button type="button" class="filter-chip ${p.mine ? 'active' : ''}" data-action="party-toggle-mine" aria-pressed="${p.mine}">${esc(uiLabel('UI-PARTY-TOGGLE-MINE', '只看我创建的'))}</button>
        <button type="button" class="btn btn-primary" data-action="party-new">${icon('plus')}${esc(uiLabel('UI-PARTY-CREATE', '新建小队'))}</button>
        <div class="roster-open-code"><input id="partyCodeOpenInput" class="input input-sm" type="text" maxlength="200" value="${esc(s.openCode || '')}" placeholder="${esc(uiLabel('UI-PARTY-OPEN-CODE-PLACEHOLDER', '输入小队码或链接'))}" aria-label="按小队码打开"><button type="button" class="btn btn-ghost btn-sm" data-action="party-open-code">${icon('search')}${esc(uiLabel('UI-PARTY-OPEN-CODE', '按小队码打开'))}</button></div>
        <button type="button" class="btn btn-ghost" data-action="party-reload">${icon('search')}${esc(uiLabel('UI-PARTY-RELOAD', '刷新小队列表'))}</button>
      </div>
      <div class="workshop-summary-bar"><span>共 <strong>${esc(String(Number(p.total) || 0))}</strong> 支跑团小队</span>${rosterSessionStatus()}</div>
      ${body}`;
  }

  function renderPartyDetailPane() {
    const s = ui.roster;
    const backButton = `<button type="button" class="btn btn-ghost btn-sm" data-action="party-back">${esc(uiLabel('UI-PARTY-BACK', '← 返回小队列表'))}</button>`;
    if (s.detailLoading && !s.detail) {
      return `<div class="party-detail-top">${backButton}</div>${renderCloudSkeleton('detail')}`;
    }
    if (s.detailError && !s.detail) {
      return `<div class="party-detail-top">${backButton}</div>${renderCloudStatePanel({
        variant: 'error',
        iconName: 'flag',
        title: uiLabel('UI-PARTY-ERROR', '暂时读不到跑团小队'),
        message: s.detailError,
        retryAction: 'party-detail-refresh',
        retryLabel: uiLabel('UI-PARTY-REFRESH', '刷新小队'),
      })}`;
    }
    const party = s.detail;
    if (!party) return '';
    const code = party.code || s.selectedCode || '';
    const members = Array.isArray(party.members) ? party.members : [];
    const actions = [
      backButton,
      `<button type="button" class="btn btn-soft btn-sm" data-action="party-copy-link" data-code="${esc(code)}">${icon('copy')}${esc(uiLabel('UI-PARTY-COPY-GM-LINK', '复制 GM 网页链接'))}</button>`,
      `<button type="button" class="btn btn-ghost btn-sm" data-action="party-detail-refresh">${icon('search')}${esc(uiLabel('UI-PARTY-REFRESH', '刷新小队'))}</button>`,
    ];
    if (party.isOwner) {
      actions.push(`<button type="button" class="btn btn-ghost btn-sm" data-action="party-edit-open">${icon('edit')}${esc(uiLabel('UI-PARTY-EDIT', '编辑小队'))}</button>`);
      actions.push(`<button type="button" class="btn btn-danger btn-sm" data-action="party-delete">${icon('trash')}${esc(uiLabel('UI-PARTY-DELETE', '解散小队'))}</button>`);
    }
    const membersHtml = members.length
      ? `<div class="party-grid">${members.map(renderPartyMemberCard).join('')}</div>`
      : `<div class="panel"><div class="empty-state"><div class="empty-icon">${icon('relations')}</div><p>${esc(uiLabel('UI-PARTY-EMPTY-MEMBERS', '还没有成员，添加角色入队后即可并排查看。'))}</p><button type="button" class="btn btn-primary" data-action="party-add-open">${icon('plus')}${esc(uiLabel('UI-PARTY-ADD-MEMBER', '添加角色入队'))}</button></div></div>`;
    return `<div class="party-detail-top"><div class="party-detail-actions">${actions.join('')}</div></div>
      <section class="party-detail-head">
        <p class="eyebrow">PARTY DASHBOARD · GM 视图</p>
        <div class="party-detail-title-row"><h2>${esc(party.name || '未命名小队')}</h2><span class="roster-code">${esc(code)}</span></div>
        <p class="party-detail-meta">${icon('flag')}GM · ${esc(party.gmName || party.creatorName || '未署名')} <span>·</span> ${esc(uiLabel('UI-PARTY-MEMBER-COUNT', '{数量} 名成员', { 数量: String(members.length) }))}</p>
        ${party.description ? `<p class="party-detail-desc">${esc(party.description)}</p>` : ''}
        ${!party.isOwner ? `<div class="cloud-note">${icon('info')}<span>${esc(uiLabel('UI-PARTY-NOT-OWNER-HINT', '非创建者只能添加自己上传的角色或填写角色分享码，且只能移除自己添加的角色。'))}</span></div>` : ''}
      </section>
      ${s.partyForm && s.partyForm.mode === 'edit' ? renderPartyFormPanel() : ''}
      ${s.memberForm && s.memberForm.open ? renderPartyMemberForm(party) : ''}
      <div class="party-dashboard-head"><h3>${icon('relations')}${esc(uiLabel('UI-PARTY-DASHBOARD-TITLE', 'GM 并排仪表盘'))}</h3><button type="button" class="btn btn-primary btn-sm" data-action="party-add-open">${icon('plus')}${esc(uiLabel('UI-PARTY-ADD-MEMBER', '添加角色入队'))}</button></div>
      ${membersHtml}`;
  }

  function renderRoster() {
    const s = ui.roster;
    const tab = s.tab === 'parties' ? 'parties' : 'shares';
    const tabs = `<div class="roster-tabs" role="tablist" aria-label="角色一览与跑团小队">
      <button type="button" class="roster-tab ${tab === 'shares' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'shares'}" data-action="roster-tab" data-tab="shares">${icon('relations')}${esc(uiLabel('UI-ROSTER-TAB-SHARES', '云端角色卡'))}</button>
      <button type="button" class="roster-tab ${tab === 'parties' ? 'is-active' : ''}" role="tab" aria-selected="${tab === 'parties'}" data-action="roster-tab" data-tab="parties">${icon('flag')}${esc(uiLabel('UI-PARTY-TAB-TITLE', '跑团小队（GM 视图）'))}</button>
    </div>`;
    let pane = '';
    if (tab === 'shares') pane = renderRosterSharesPane();
    else if (s.detailLoading || s.detail || s.detailError) pane = renderPartyDetailPane();
    else pane = renderPartyListPane();
    return `<section class="page page-roster">
      ${pageHead(uiLabel('UI-ROSTER-EYEBROW', 'CLOUD ROSTER · 云端角色广场'), uiLabel('UI-ROSTER-TITLE', '角色一览'), 'ROST-01')}
      ${tabs}
      ${pane}
    </section>`;
  }

  function renderRosterDialog() {
    const dialog = $('#rosterDialog');
    if (!dialog) return;
    const viewer = ui.roster.viewer;
    if (!viewer) { dialog.innerHTML = ''; return; }
    dialog.innerHTML = renderCloudShareViewerHtml(viewer);
    requestAnimationFrame(() => { autoGrowAll(dialog); });
  }

  function renderCloudShareViewerHtml(viewer) {
    const client = cloudClient();
    const closeButton = `<button type="button" class="icon-btn" data-action="close-dialog" aria-label="${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}">${icon('close')}</button>`;
    const head = `<div class="modal-head"><div><p class="eyebrow">CLOUD SHARE · 只读角色卡</p><h2>${icon('scroll')}${esc(uiLabel('UI-ROSTER-DETAIL-TITLE', '只读角色卡'))}</h2><p>${esc(uiCopyLine('ROST-02', 0))}</p></div>${closeButton}</div>`;
    if (viewer.loading) {
      return `<div class="modal-card cloud-card readonly-sheet">${head}<div class="modal-body">${renderCloudSkeleton('detail')}</div></div>`;
    }
    if (viewer.error) {
      const extraHtml = `<button type="button" class="btn btn-primary" data-action="roster-open-share" data-code="${esc(viewer.code || '')}">${icon('arrow')}重试读取</button><button type="button" class="btn btn-ghost" data-action="close-dialog">${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}</button>`;
      return `<div class="modal-card cloud-card readonly-sheet">${head}<div class="modal-body">${renderCloudStatePanel({
        variant: 'error',
        iconName: 'scroll',
        title: '暂时读不到这张角色卡',
        message: viewer.error,
        extraHtml,
        offlineHint: true,
      })}</div></div>`;
    }
    const share = viewer.share;
    const card = share && share.card && typeof share.card === 'object' ? share.card : null;
    if (!card) {
      return `<div class="modal-card cloud-card readonly-sheet">${head}<div class="modal-body"><div class="cloud-error" role="alert">${icon('info')}<span>云端角色卡内容不完整。</span></div><div class="readonly-actions"><button type="button" class="btn btn-ghost" data-action="close-dialog">${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}</button></div></div></div>`;
    }
    let d = null;
    try { d = computeCharacter(share.card); } catch (error) { d = null; }
    if (!d) {
      return `<div class="modal-card cloud-card readonly-sheet">${head}<div class="modal-body"><div class="cloud-error" role="alert">${icon('info')}<span>这张云端角色卡的数值暂时无法计算，可能缺少必要字段。</span></div><div class="readonly-actions"><button type="button" class="btn btn-ghost" data-action="close-dialog">${esc(uiLabel('UI-BTN-CLOSE', '关闭'))}</button></div></div></div>`;
    }
    const profile = card.profile && typeof card.profile === 'object' ? card.profile : {};
    const name = String(profile.name || share.name || '').trim() || '未命名角色';
    const cls = String(profile.cls || share.profession || '').trim();
    const lvl = parseLevel(profile.level || share.level);
    const metaBits = [cls || '尚未选择职业', lvl ? 'Lv.' + lvl : '未定级', share.authorName ? '作者 · ' + share.authorName : ''].filter(Boolean);
    const code = share.code || viewer.code || '';
    const gallery = Array.isArray(share.gallery) ? share.gallery.filter(value => typeof value === 'string' && /^data:image\//i.test(value)) : [];
    const previewIndex = Number.isInteger(viewer.previewIndex) ? viewer.previewIndex : -1;
    const previewUrl = previewIndex >= 0 && previewIndex < gallery.length ? gallery[previewIndex] : '';
    const pageUrl = client ? client.sharePageUrl(code) : '';
    const attrHtml = ATTR_DEFS.map(def => {
      const attr = d.attrs && d.attrs[def.key] ? d.attrs[def.key] : { total: 0, transcendent: false };
      let valueHtml = fmt(attr.total);
      if (def.key === 'intelligence' && d.intelligence && d.intelligence.enabled) valueHtml = `${fmt(d.intelligence.current)} / ${fmt(d.intelligence.max)}`;
      return `<span class="readonly-attr ${attr.transcendent ? 'is-transcendent' : ''}"><span class="readonly-attr-name">${esc(def.label)}${attr.transcendent ? `<span class="transcendent-badge compact">${esc(uiLabel('UI-ROSTER-TRANSCENDENT', '超凡 · D100'))}</span>` : ''}</span><b class="readonly-attr-value">${esc(valueHtml)}</b></span>`;
    }).join('');
    const skills = Array.isArray(card.skills) ? card.skills.filter(skill => skill && typeof skill === 'object') : [];
    const skillEntries = [];
    skills.forEach(skill => {
      const owner = grantedSkillOwner(card, skill);
      const def = getSkillProfession(skill.professionCode);
      const fields = readonlySkillFieldPairs(skill.fields, def);
      const notes = String(skill.notes || '').trim();
      const firstField = fields.find(pair => pair.key !== '特征');
      const effects = owner
        ? grantEffectsForSkill(skill, owner, card).map(row => ({
          label: MARKER_ENHANCEMENT_LABELS[row.kind] || '给魔法的效果',
          ownerName: String(row.ownerName || '').trim(),
          effect: String(row.effect || '').trim(),
        }))
        : [];
      const preview = owner ? readonlyGrantPreview(fields, notes) : (skillPreviewText(skill) || notes || (firstField && firstField.value) || '');
      skillEntries.push({
        grant: Boolean(owner),
        name: String(skill.name || '').trim() || (owner ? '未命名法术' : '未命名技能'),
        professionLabel: owner ? '' : (def ? [def.name, def.skillType].filter(Boolean).join(' · ') : ''),
        sourceLabel: owner ? readonlyGrantedOwnerLabel({ ownerKind: owner.kind, ownerName: owner.ownerName }) : '',
        status: owner
          ? readonlyGrantedStatus({ ownerActive: owner.ownerActive, skill })
          : (skill.equipped === false ? uiLabel('UI-ROSTER-UNEQUIPPED', '未装配') : ''),
        tags: skillTags(skill),
        fields,
        notes,
        effects,
        preview: String(preview || '').trim(),
      });
    });
    const seenLegacyIds = new Set(skills.map(skill => skill.id).filter(Boolean));
    legacyGrantedSpellEntries(card).forEach(entry => {
      const grant = entry.grant && typeof entry.grant === 'object' ? entry.grant : {};
      if (grant.id && seenLegacyIds.has(grant.id)) return;
      if (grant.id) seenLegacyIds.add(grant.id);
      const fields = readonlySkillFieldPairs(grant.fields, null);
      const notes = String(grant.notes || '').trim();
      skillEntries.push({
        grant: true,
        name: String(grant.name || '').trim() || '未命名法术',
        professionLabel: '',
        sourceLabel: readonlyGrantedOwnerLabel(entry),
        status: readonlyGrantedStatus(entry),
        tags: typeof MAGIC_TOOLS.spellTags === 'function' ? MAGIC_TOOLS.spellTags(grant) : splitTags(grant.fields && grant.fields['特征']),
        fields,
        notes,
        effects: grantEffectsForSkill(grant, { kind: entry.ownerKind, markerId: entry.ownerId }, card).map(row => ({
          label: MARKER_ENHANCEMENT_LABELS[row.kind] || '给魔法的效果',
          ownerName: String(row.ownerName || '').trim(),
          effect: String(row.effect || '').trim(),
        })),
        preview: String(readonlyGrantPreview(fields, notes) || '').trim(),
      });
    });
    const skillList = skillEntries.length
      ? `<div class="readonly-skills">${skillEntries.map(entry => {
        const badges = [];
        if (entry.professionLabel) badges.push(`<span class="readonly-badge">${esc(entry.professionLabel)}</span>`);
        if (entry.sourceLabel) badges.push(`<span class="readonly-badge readonly-badge-grant">${esc(entry.sourceLabel)}</span>`);
        if (entry.status) badges.push(`<span class="readonly-badge readonly-badge-off">${esc(entry.status)}</span>`);
        return `<details class="readonly-entry readonly-skill"><summary class="readonly-entry-summary"><span class="readonly-entry-head"><span class="readonly-entry-title"><strong>${esc(entry.name)}</strong>${badges.join('')}</span><span class="readonly-entry-fold" aria-hidden="true">▾</span></span>${entry.preview ? `<span class="readonly-entry-preview">${esc(entry.preview)}</span>` : ''}</summary><div class="readonly-entry-body">${readonlySkillBodyHtml(entry)}</div></details>`;
      }).join('')}</div>`
      : `<p class="readonly-empty">${esc(uiLabel('UI-ROSTER-NO-SKILLS', '还没有技能。'))}</p>`;
    const traitEntries = [];
    try {
      getAutoFeatureGroups(card).forEach(group => {
        (group.features || []).forEach(feature => traitEntries.push({
          name: String(feature.name || '').trim() || '未命名特性',
          source: [group.title || '', group.context || ''].filter(Boolean).join(' · '),
          text: String(feature.effect || feature.description || feature.summary || '').trim(),
          note: '',
        }));
      });
    } catch (error) { /* 特性参考不完整时仍显示自选特性 */ }
    const customTraits = Array.isArray(card.customTraits) ? card.customTraits.filter(trait => trait && (String(trait.name || '').trim() || String(trait.effect || '').trim() || String(trait.note || '').trim())) : [];
    customTraits.forEach(trait => traitEntries.push({
      name: String(trait.name || '').trim() || '自选特性',
      source: '自选特性',
      text: String(trait.effect || trait.description || trait.summary || '').trim(),
      note: String(trait.note || '').trim(),
    }));
    const traitList = traitEntries.length
      ? `<div class="readonly-traits">${traitEntries.map(entry => {
        const preview = entry.text || entry.note || '';
        const badges = entry.source ? `<span class="readonly-badge">${esc(entry.source)}</span>` : '';
        const sourceHtml = entry.source ? `<div class="readonly-entry-source"><span class="readonly-entry-label">来源</span><span>${esc(entry.source)}</span></div>` : '';
        const textHtml = entry.text ? `<div class="readonly-entry-block"><div class="readonly-entry-label">特性效果</div><p class="readonly-pre">${esc(entry.text)}</p></div>` : '';
        const noteHtml = entry.note ? `<div class="readonly-entry-block"><div class="readonly-entry-label">备注</div><p class="readonly-pre">${esc(entry.note)}</p></div>` : '';
        const contentHtml = textHtml + noteHtml;
        return `<details class="readonly-entry readonly-trait"><summary class="readonly-entry-summary"><span class="readonly-entry-head"><span class="readonly-entry-title"><strong>${esc(entry.name)}</strong>${badges}</span><span class="readonly-entry-fold" aria-hidden="true">▾</span></span>${preview ? `<span class="readonly-entry-preview">${esc(preview)}</span>` : ''}</summary><div class="readonly-entry-body">${sourceHtml}${contentHtml || '<p class="readonly-empty-body">暂无更多详细内容</p>'}</div></details>`;
      }).join('')}</div>`
      : `<p class="readonly-empty">${esc(uiLabel('UI-ROSTER-NO-TRAITS', '还没有特性。'))}</p>`;
    const inventory = card.inventory && typeof card.inventory === 'object' ? card.inventory : {};
    const inventoryItemHtml = (item, kind) => {
      const title = String(item.name || '').trim() || '未命名物品';
      const quality = String(item.quality || '').trim();
      const type = String(item.type || '').trim();
      const qty = Number(item.quantity);
      const unit = String(item.unit || '').trim();
      const qtyText = Number.isFinite(qty) ? `×${fmt(qty)}` : '';
      const quantityText = [qtyText, unit].filter(Boolean).join(' ');
      const price = String(item.price ?? '').trim();
      const priceStatus = item.priceStatus || '';
      const priceLabel = priceStatus === 'legacy_era' ? '旧时代标价' : priceStatus === 'non_monetary' ? '非卖品' : '售价';
      const priceNote = String(item.priceNote || '').trim();
      const summary = String(item.summary || '').trim();
      const effect = String(item.effect || '').trim();
      const notes = String(item.notes || '').trim();
      const description = String(item.description || '').trim();
      const legacyShow = Boolean(description) && (!(summary || effect || notes) || (description !== summary && description !== effect && description !== notes));
      const customFields = (Array.isArray(item.fields) ? item.fields : []).map(field => ({
        key: String(field && field.key || '').trim(),
        value: String(field && field.value || '').trim(),
      })).filter(field => field.value && !(field.key && itemColumnCoreMeta(canonicalItemColumnName(field.key))));
      const badges = [`<span class="readonly-badge readonly-item-kind">${esc(kind)}</span>`];
      if (quality) badges.push(`<span class="readonly-badge">${esc(quality)}</span>`);
      if (type) badges.push(`<span class="readonly-badge">${esc(type)}</span>`);
      if (quantityText) badges.push(`<span class="readonly-badge readonly-badge-qty">${esc(quantityText)}</span>`);
      if (priceStatus === 'legacy_era' || priceStatus === 'non_monetary') badges.push(`<span class="readonly-badge readonly-badge-warn">${esc(priceLabel)}</span>`);
      const pairs = [];
      if (quality) pairs.push({ label: '品质', value: quality });
      if (type) pairs.push({ label: '类型', value: type });
      if (quantityText) pairs.push({ label: '数量', value: quantityText });
      if (price || priceStatus || priceNote) pairs.push({ label: priceLabel, value: price || '—' });
      if (priceNote) pairs.push({ label: '标价说明', value: priceNote });
      customFields.forEach(field => pairs.push({ label: field.key || '栏目', value: field.value }));
      const kvHtml = readonlyKvHtml(pairs);
      const block = (label, value) => value ? `<div class="readonly-entry-block"><div class="readonly-entry-label">${esc(label)}</div><p class="readonly-pre">${esc(value)}</p></div>` : '';
      const blocks = [
        block('简介', summary),
        block('效果', effect),
        block('备注 / PS', notes),
        legacyShow ? block('旧版说明', description) : '',
      ].filter(Boolean).join('');
      const bodyHtml = kvHtml || blocks ? `${kvHtml}${blocks}` : '<p class="readonly-empty-body">暂无更多详细内容</p>';
      const preview = summary || effect || notes || description || (customFields[0] && customFields[0].value) || (price ? `${priceLabel}：${price}` : '');
      return `<details class="readonly-entry readonly-item"><summary class="readonly-entry-summary"><span class="readonly-entry-head"><span class="readonly-entry-title"><strong>${esc(title)}</strong>${badges.join('')}</span><span class="readonly-entry-fold" aria-hidden="true">▾</span></span>${preview ? `<span class="readonly-entry-preview">${esc(preview)}</span>` : ''}</summary><div class="readonly-entry-body">${bodyHtml}</div></details>`;
    };
    const inventoryItemHasContent = item => Boolean(item && typeof item === 'object' && (String(item.name || '').trim() || String(item.description || '').trim() || String(item.summary || '').trim() || String(item.effect || '').trim() || String(item.notes || '').trim() || (Array.isArray(item.fields) && item.fields.some(field => field && (String(field.key || '').trim() || String(field.value || '').trim())))));
    const backpack = (Array.isArray(inventory.backpack) ? inventory.backpack : []).filter(inventoryItemHasContent);
    const warehouse = (Array.isArray(inventory.warehouse) ? inventory.warehouse : []).filter(inventoryItemHasContent);
    const inventoryCount = backpack.length + warehouse.length;
    const inventoryHtml = inventoryCount
      ? `<div class="readonly-inventory">${backpack.map(item => inventoryItemHtml(item, '背包')).join('')}${warehouse.map(item => inventoryItemHtml(item, '仓库')).join('')}</div>`
      : `<p class="readonly-empty">${esc(uiLabel('UI-ROSTER-NO-INVENTORY', '行囊是空的。'))}</p>`;
    const coin = d.resources && d.resources.coin ? d.resources.coin.balance : 0;
    const armor = d.specials ? d.specials.armor : 0;
    const dodge = d.specials && d.specials.dodge !== undefined && d.specials.dodge !== null ? fmt(d.specials.dodge) : '—';
    const galleryHtml = gallery.length
      ? `<section class="readonly-section"><h3>${esc(uiLabel('UI-ROSTER-SECTION-GALLERY', '立绘'))}</h3>${previewUrl ? `<div class="readonly-preview"><img src="${esc(previewUrl)}" alt="${esc(name + ' 的立绘预览')}"><button type="button" class="btn btn-ghost btn-sm" data-action="roster-preview-close">${esc(uiLabel('UI-ROSTER-PREVIEW-CLOSE', '收起预览'))}</button></div>` : ''}<div class="readonly-gallery">${gallery.map((url, index) => `<button type="button" class="readonly-gallery-thumb ${index === previewIndex ? 'is-active' : ''}" data-action="roster-preview-image" data-index="${index}" title="${esc(uiLabel('UI-ROSTER-CLICK-PREVIEW', '点击预览立绘'))}" aria-label="${esc('预览立绘 ' + (index + 1))}"><img src="${esc(url)}" alt="${esc('立绘 ' + (index + 1))}" loading="lazy"></button>`).join('')}</div></section>`
      : '';
    const ownerActions = share.isOwner
      ? `<div class="readonly-owner-actions">
          <button type="button" class="btn btn-danger btn-sm" data-action="roster-overwrite-share" data-code="${esc(code)}" ${viewer.busy ? 'disabled' : ''}>${icon('upload')}${esc(viewer.busy ? '正在覆盖更新…' : uiLabel('UI-ROSTER-OVERWRITE', '用当前本地角色覆盖更新此卡'))}</button>
          <button type="button" class="btn btn-danger btn-sm" data-action="roster-delete-share" data-code="${esc(code)}">${icon('trash')}${esc(uiLabel('UI-ROSTER-DELETE', '撤回删除此云端卡'))}</button>
        </div>`
      : `<div class="readonly-notice">${icon('info')}<span>${esc(uiLabel('UI-ROSTER-NOT-OWNER-NOTE', '只读浏览 · 仅上传者可修改'))}</span></div>`;
    return `<div class="modal-card cloud-card readonly-sheet">
      ${head}
      <div class="modal-body">
        <div class="readonly-hero">
          ${rosterAvatarHtml(share.avatarDataUrl, name, 'readonly-avatar')}
          <div class="readonly-hero-copy">
            <div class="readonly-hero-name"><h3>${esc(name)}</h3>${share.isOwner ? `<span class="roster-badge-owner">${icon('check')}${esc(uiLabel('UI-ROSTER-OWNER-BADGE', '我上传的'))}</span>` : ''}</div>
            <p class="readonly-meta">${esc(metaBits.join(' · '))}</p>
            <p class="readonly-meta readonly-code-line"><span class="roster-code">${esc(code)}</span><span>${esc(uiLabel('UI-ROSTER-VIEWS', '浏览 {数量}', { 数量: String(Number(share.views) || 0) }))}</span><span class="chip">${esc(uiLabel('UI-ROSTER-READONLY-TAG', '只读'))}</span></p>
          </div>
        </div>
        ${ownerActions}
        <div class="readonly-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="roster-copy-link" data-code="${esc(code)}">${icon('copy')}${esc(uiLabel('UI-ROSTER-COPY-LINK', '复制分享链接'))}</button>
          ${pageUrl ? `<a class="btn btn-ghost btn-sm" href="${esc(pageUrl)}" target="_blank" rel="noopener noreferrer">${icon('cloud')}${esc(uiLabel('UI-ROSTER-OPEN-WEB', '打开网页版'))}</a>` : ''}
          <button type="button" class="btn btn-soft btn-sm" data-action="roster-import-local" data-code="${esc(code)}">${icon('download')}${esc(uiLabel('UI-ROSTER-IMPORT-LOCAL', '导入为本地副本'))}</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="roster-add-to-party" data-code="${esc(code)}">${icon('plus')}${esc(uiLabel('UI-ROSTER-ADD-TO-PARTY', '加入小队'))}</button>
        </div>
        <section class="readonly-section">
          <h3>${esc(uiLabel('UI-ROSTER-SECTION-VITALS', '生命、精神与防御'))}</h3>
          ${renderPartyVitals(d)}
          <div class="party-stat-line" style="margin-top:8px">
            <span class="party-stat"><small>${esc(uiLabel('UI-ROSTER-ARMOR', '护甲'))}</small><b>${fmt(armor)}</b></span>
            <span class="party-stat"><small>${esc(uiLabel('UI-ROSTER-DODGE', '闪避'))}</small><b>${esc(dodge)}</b></span>
            <span class="party-stat"><small>${esc(uiLabel('UI-ROSTER-COIN', '时空币'))}</small><b>${fmt(coin)}</b></span>
          </div>
        </section>
        <section class="readonly-section"><h3>${esc(uiLabel('UI-ROSTER-SECTION-ATTRS', '六维属性'))}</h3><div class="readonly-attrs">${attrHtml}</div></section>
        <section class="readonly-section"><h3>${esc(uiLabel('UI-ROSTER-SECTION-SKILLS', '技能列表'))}${skillEntries.length ? ` <span class="readonly-section-hint">共 ${skillEntries.length} 项 · 点击展开详情</span>` : ''}</h3>${skillList}</section>
        <section class="readonly-section"><h3>${esc(uiLabel('UI-ROSTER-SECTION-TRAITS', '特性'))}${traitEntries.length ? ` <span class="readonly-section-hint">共 ${traitEntries.length} 项 · 点击展开详情</span>` : ''}</h3>${traitList}</section>
        <section class="readonly-section"><h3>${esc(uiLabel('UI-ROSTER-SECTION-INVENTORY', '行囊与时空币'))}${inventoryCount ? ` <span class="readonly-section-hint">共 ${inventoryCount} 项 · 点击展开详情</span>` : ''}</h3><div class="readonly-coin-line">${icon('coin')}${esc(uiLabel('UI-ROSTER-COIN', '时空币'))} <b>${fmt(coin)}</b></div>${inventoryHtml}</section>
        ${galleryHtml}
        <div class="readonly-notice">${icon('info')}<span>${esc(uiCopyLine('ROST-02', 1))}</span></div>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------------------
  // Event wiring & boot
  // ------------------------------------------------------------------------

  function cleanupDialogState(dialog) {
    if (!dialog) return;
    hideFloatingHelp();
    if (dialog.id === 'attrDialog') ui.attrEditor = null;
    if (dialog.id === 'statDialog') ui.statEditor = null;
    if (dialog.id === 'ledgerDialog') ui.ledgerEditor = null;
    if (dialog.id === 'skillDialog') ui.skillParse = null;
    if (dialog.id === 'markerDialog') ui.markerDialog = null;
    if (dialog.id === 'itemDialog') ui.itemEditor = null;
    if (dialog.id === 'imageDialog') { ui.imageDialog = null; dialog.classList.remove('image-modal-wide'); }
    if (dialog.id === 'cloudDialog') ui.cloud.dialog = null;
    if (dialog.id === 'rosterDialog') ui.roster.viewer = null;
  }

  function bindEvents() {
    ensureImageUploadInput();
    document.addEventListener('input', onInput);
    document.addEventListener('change', onChange);
    document.addEventListener('focusin', event => {
      const target = event.target;
      if (target instanceof HTMLInputElement && (target.matches('[data-formula-input]') || target.classList.contains('vital-current-formula'))) {
        ui.formulaTarget = target;
      }
    });
    document.addEventListener('mousedown', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && target.closest('[data-action="insert-formula-ref"]')) event.preventDefault();
    });
    document.addEventListener('click', event => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target) return;
      const openItemMenu = target.closest('.item-more-menu');
      const itemMenuAction = target.closest('.item-more-popover [data-action]');
      $$('.item-more-menu[open]').forEach(menu => {
        if (menu !== openItemMenu || itemMenuAction) menu.open = false;
      });
      const topMoreMenu = $('#topMoreMenu');
      if (topMoreMenu && topMoreMenu.open && !target.closest('#topMoreMenu')) topMoreMenu.open = false;
      if (!target.closest('.ui-help')) $$('.ui-help[open]').forEach(details => { details.open = false; });
      const actionEl = target.closest('[data-action]');
      if (actionEl && !(actionEl.matches('select[data-action="change-item-format"]'))) {
        event.preventDefault();
        Promise.resolve(handleAction(actionEl)).catch(error => {
          console.error(error);
          toast('操作没有完成：' + (error && error.message ? error.message : '未知错误'), 'error', 4200);
        });
        return;
      }
      const dialog = target.closest('dialog');
      if (dialog && target === dialog) {
        const skillParseRaw = ui.skillParse ? String(ui.skillParse.raw ?? ui.skillParse.text ?? '').trim() : '';
        const markerDialogRaw = ui.markerDialog ? String(ui.markerDialog.raw ?? ui.markerDialog.text ?? '').trim() : '';
        const editingDialog = (dialog.id === 'itemDialog' && ui.itemEditor)
          || (dialog.id === 'skillDialog' && ui.skillParse && skillParseRaw)
          || (dialog.id === 'markerDialog' && ui.markerDialog && markerDialogRaw);
        if (editingDialog) {
          toast('编辑窗口请点「取消」或「保存 / 完成」关闭，避免误触丢失内容', 'info', 2400);
          return;
        }
        dialog.close('dismiss');
      }
    });

    document.addEventListener('submit', event => {
      if (event.target && event.target.id === 'glanceSearchForm') {
        event.preventDefault();
        renderGlanceSearchSubmit();
      }
    });

    document.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement && event.target.matches('[data-linkage-summary-input]')) {
        event.preventDefault();
        const editor = event.target.closest('.linkage-summary-editor');
        const button = editor ? editor.querySelector('[data-action="save-linkage-summary"]') : null;
        if (button) Promise.resolve(handleAction(button)).catch(error => {
          console.error(error);
          toast('操作没有完成：' + (error && error.message ? error.message : '未知错误'), 'error', 4200);
        });
        return;
      }
      if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !event.isComposing && event.target instanceof HTMLInputElement
        && (event.target.id === 'skillSearch' || event.target.id === 'librarySearch' || event.target.id === 'itemSearch')) {
        event.preventDefault();
        const kind = event.target.id === 'skillSearch' ? 'skill' : event.target.id === 'librarySearch' ? 'library' : 'item';
        moveListSelection(kind, event.key === 'ArrowDown' ? 1 : -1);
        return;
      }
      if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement
        && (event.target.matches('[data-formula-input], [data-skill-effect-formula], [data-skill-effect-snippet], [data-skill-effect-label]') || event.target.classList.contains('vital-current-formula'))) {
        event.preventDefault();
        event.target.blur();
        return;
      }
      if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement && event.target.id === 'itemNewColumnName') {
        event.preventDefault();
        const button = $('#itemDialog [data-action="add-item-column"]');
        if (button) Promise.resolve(handleAction(button)).catch(error => {
          console.error(error);
          toast('操作没有完成：' + (error && error.message ? error.message : '未知错误'), 'error', 4200);
        });
        return;
      }
      if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement && event.target.id === 'originCustomKnowledgeInput') {
        event.preventDefault();
        const button = $('[data-action="add-origin-custom-knowledge"]');
        if (button) Promise.resolve(handleAction(button)).catch(error => {
          console.error(error);
          toast('操作没有完成：' + (error && error.message ? error.message : '未知错误'), 'error', 4200);
        });
        return;
      }
      if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement
        && event.target.dataset && Object.prototype.hasOwnProperty.call(event.target.dataset, 'itemColumn')
        && (event.target.dataset.colField || 'value') === 'key') {
        event.preventDefault();
        event.target.blur();
        return;
      }
      if (event.key === 'Enter' && !event.isComposing && event.target instanceof HTMLInputElement) {
        if (event.target.id === 'cloudShareCodeInput') {
          event.preventDefault();
          const input = event.target;
          ui.cloud.import.code = input.value;
          Promise.resolve(importSharedCard(input.value)).catch(error => {
            console.error(error);
            toast('操作没有完成：' + (error && error.message ? error.message : '未知错误'), 'error', 4200);
          });
          return;
        }
        if (event.target.id === 'cloudEmail' || event.target.id === 'cloudPassword' || event.target.id === 'cloudNickname') {
          event.preventDefault();
          Promise.resolve(submitCloudAuth()).catch(error => {
            console.error(error);
            toast('操作没有完成：' + (error && error.message ? error.message : '未知错误'), 'error', 4200);
          });
          return;
        }
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        let selector = '';
        if (activeRoute === 'skills') selector = '#skillSearch';
        else if (activeRoute === 'library') selector = '#librarySearch';
        else if (activeRoute === 'items') selector = '#itemSearch';
        else if (activeRoute === 'workshop') selector = '#workshopSearch';
        else if (activeRoute === 'roster') selector = ui.roster.tab === 'parties' ? '#partySearch' : '#rosterSearch';
        if (selector) {
          event.preventDefault();
          const input = $(selector);
          if (input) { input.focus(); input.select(); }
        }
      }
      if (event.key === 'Escape') {
        const topMoreMenu = $('#topMoreMenu');
        if (topMoreMenu && topMoreMenu.open) { topMoreMenu.open = false; return; }
        const openItemMenu = $('.item-more-menu[open]');
        if (openItemMenu) {
          $$('.item-more-menu[open]').forEach(menu => { menu.open = false; });
          return;
        }
        if (ui.imageDialog) {
          const confirmDialog = $('#confirmDialog');
          if (!confirmDialog || !confirmDialog.open) { closeImageDialog(); return; }
        }
        const openHelp = $('.ui-help[open]');
        if (openHelp) { openHelp.open = false; return; }
        closeNav();
      }
    });

    window.addEventListener('hashchange', () => {
      const options = ui.pendingRouteOptions || {};
      ui.pendingRouteOptions = null;
      renderRoute(options);
      if (options.scrollTo) {
        requestAnimationFrame(() => document.getElementById(options.scrollTo)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      } else if (ui.pendingScrollTarget) {
        const id = ui.pendingScrollTarget; ui.pendingScrollTarget = null;
        requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
      }
    });
    window.addEventListener('offline', () => {
      ui.networkOnline = false;
      if (['workshop', 'roster', 'library', 'items'].includes(activeRoute)) renderRoute({ keepScroll: true });
    });
    window.addEventListener('online', () => {
      ui.networkOnline = true;
      const ws = ui.cloud.workshop;
      const roster = ui.roster;
      const parties = roster.parties;
      const retryWorkshop = activeRoute === 'workshop' && ws.error && !ws.loaded;
      const retryShares = activeRoute === 'roster' && roster.error && !roster.loaded;
      const retryParties = activeRoute === 'roster' && parties.error && !parties.loaded;
      if (retryWorkshop || retryShares || retryParties) {
        toast('网络已恢复，正在重新连接云端…', 'info', 2400);
        if (retryWorkshop) loadWorkshop();
        else if (retryShares && (!retryParties || roster.tab !== 'parties')) loadShares();
        else if (retryParties) loadParties();
        else renderRoute({ keepScroll: true });
        return;
      }
      if (['workshop', 'roster', 'library', 'items'].includes(activeRoute)) renderRoute({ keepScroll: true });
    });

    $('#charChip')?.addEventListener('click', openCharDialog);
    $('#saveChip')?.addEventListener('click', () => {
      if (saveMode === 'error' && lastSaveError) toast(lastSaveError, 'error', 6200);
    });
    $('#topSaveStatus')?.addEventListener('click', () => {
      if (saveMode === 'error') { toast(lastSaveError || uiCopy('XC-13'), 'error', 6200); return; }
      const statusText = ($('#topSaveLabel')?.textContent || '').trim() || (saveMode === 'saving' ? '保存中' : '已保存');
      toast(statusText, 'info', 2200);
    });
    $('#mobileMenuBtn')?.addEventListener('click', () => { $('#sidebar')?.classList.contains('open') ? closeNav() : openNav(); });
    $('#navBackdrop')?.addEventListener('click', closeNav);
    $$('[data-route-link]').forEach(link => link.addEventListener('click', closeNav));
    $('#importBtn')?.addEventListener('click', openImportPicker);
    $('#exportBtn')?.addEventListener('click', exportCurrent);
    $('#printBtn')?.addEventListener('click', printCurrentPage);
    $('#cloudAccountBtn')?.addEventListener('click', () => openCloudAccountModal('login'));
    $('#cloudShareBtn')?.addEventListener('click', () => openCloudShareDialog());

    $$('dialog.modal').forEach(dialog => {
      dialog.addEventListener('close', () => cleanupDialogState(dialog));
    });
    document.addEventListener('toggle', event => {
      const target = event.target;
      if (target instanceof HTMLDetailsElement && target.classList.contains('ui-help')) {
        if (target.open) {
          $$('.ui-help[open]').forEach(other => { if (other !== target) other.open = false; });
          positionHelpPanel(target);
        } else if (floatingHelpOwner === target) hideFloatingHelp();
      }
      if (target instanceof HTMLDetailsElement && target.hasAttribute('data-class-core')) {
        ui.classCoreOpen = target.open;
      }
    }, true);

    window.addEventListener('beforeunload', () => {
      if (saveTimer) flushSave({ keepalive: true });
    });
    window.addEventListener('shixi-flush', () => {
      if (saveTimer || serverSavePromise) flushSave({ keepalive: true });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden' && saveTimer) flushSave();
    });
    window.addEventListener('resize', () => {
      autoGrowAll($('#main'));
      $$('.ui-help[open]').forEach(positionHelpPanel);
      syncAvatarCropDom();
    });
    window.addEventListener('scroll', () => { $$('.ui-help[open]').forEach(positionHelpPanel); }, true);
  }

  async function init() {
    applyStaticCopy();
    $('#mobileMenuBtn')?.setAttribute('aria-expanded', 'false');
    if (location.protocol !== 'http:' && location.protocol !== 'https:') { renderBackendOnlyNotice(); return; }
    if (isNativeLocal() && typeof MutationObserver === 'function' && document.body) {
      let androidHydrateQueued = false;
      const scheduleAndroidHydrate = typeof queueMicrotask === 'function'
        ? callback => queueMicrotask(callback)
        : callback => Promise.resolve().then(callback);
      new MutationObserver(mutations => {
        if (androidHydrateQueued) return;
        androidHydrateQueued = true;
        scheduleAndroidHydrate(() => {
          androidHydrateQueued = false;
          hydrateAndroidImages(document);
        });
      }).observe(document.body, { childList: true, subtree: true });
      hydrateAndroidImages(document);
    }
    $('#main').innerHTML = `<section class="page"><div class="panel"><div class="empty-state" style="min-height:360px"><div class="empty-icon">${icon('spark')}</div><h2>${isNativeLocal() ? '正在打开本机角色卡…' : '正在连接角色卡后端…'}</h2><p>${isNativeLocal() ? '读取本机角色数据与内置官方目录' : '读取角色数据与官方技能库'}</p></div></div></section>`;
    try { await bootstrapServer(); }
    catch (error) {
      RUNTIME.ready = false;
      setSaveState('error');
      renderBootError(error);
      return;
    }
    updateRuntimeChrome();
    bindEvents();
    updateCloudChrome();
    refreshCloudSession();
    if (!location.hash || !Object.prototype.hasOwnProperty.call(ROUTES, location.hash.replace(/^#/, ''))) {
      try { history.replaceState(null, '', '#overview'); } catch (error) { location.hash = 'overview'; }
    }
    renderRoute();
    setSaveState('saved');
    ackHotfixIfSupported();
    refreshAppVersionText();
    loadPlatformUpdateStatus().catch(() => {});
    setTimeout(() => {
      checkAppUpdates({ silent: true }).catch(() => {});
    }, 2200);
  }

  window.ShixiRuntimeFlush = async () => {
    if (saveTimer || serverSavePromise) await flushSave({ keepalive: true });
    return true;
  };
  init();
})();
