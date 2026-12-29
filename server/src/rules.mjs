// 时隙卡册后端：内嵌规则数据与派生数值计算（不执行 Excel 公式，不含骰点规则）。
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { analyzeSkillCosts } from './skill-mechanics.mjs';
import { SKILL_PROFESSIONS } from './skill-schema.mjs';
import formulaTools from '../../src/formula-tools.js';
import skillTools from '../../src/skill-tools.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const referencePath = path.resolve(here, '..', '..', 'src', 'reference-data.js');
const context = { window: {} };
vm.runInNewContext(readFileSync(referencePath, 'utf8'), context, { filename: referencePath });
export const REFERENCE = context.window.TIME_SPACE_REFERENCE;

export const ATTR_DEFS = [
  { key: 'strength', label: '力量' },
  { key: 'agility', label: '敏捷' },
  { key: 'constitution', label: '体质' },
  { key: 'intelligence', label: '智力' },
  { key: 'temperament', label: '气质' },
  { key: 'willpower', label: '意志' },
  { key: 'perception', label: '感知' },
];
export const ATTR_LABEL = Object.fromEntries(ATTR_DEFS.map(d => [d.key, d.label]));

export const DAMAGE_TYPES = [
  { key: 'all', label: '全能' },
  { key: 'physical', label: '物理' },
  { key: 'energy', label: '能量' },
  { key: 'magic', label: '魔法' },
  { key: 'science', label: '科学' },
  { key: 'mental', label: '精神' },
];
export const SPECIAL_KEYS = [
  'armor', 'resistance', 'hit',
  ...DAMAGE_TYPES.map(t => 'dr_' + t.key),
  ...DAMAGE_TYPES.map(t => 'db_' + t.key),
];
export const SPECIAL_LABELS = Object.fromEntries([
  ['armor', '护甲'], ['resistance', '抗性'], ['hit', '命中'],
  ...DAMAGE_TYPES.flatMap(t => [['dr_' + t.key, t.label + '减伤'], ['db_' + t.key, t.label + '增伤']]),
]);
export const CLASS_BY_NAME = Object.fromEntries(REFERENCE.classes.map(c => [c.name, c]));

export const ALL_ATTR_KEYS = ATTR_DEFS.map(def => def.key);

/**
 * 【升级成长】天赋提升规则（基准角色卡 1.3.0 · 各战职 talentGuide）。
 * 每提升 1 个职业等级：
 *   - all：七项基础属性每项增加的的天赋值；
 *   - fixed：额外固定增加的属性（例如魔法师智力额外 +1，使其该级共 +2）；
 *   - choice：达到该级后由玩家自选一项属性额外增加 amount 点。
 * 天赋值提升会按同一数值带动属性值（属性总值 = 天赋总值 + 属性增减 - 代偿）。
 */
export const TALENT_GROWTH_RULES = Object.freeze({
  武者: { all: 1, fixed: {}, choice: { amount: 1, options: ['strength', 'agility', 'constitution'] } },
  异能者: { all: 1, fixed: {}, choice: { amount: 1, options: ['intelligence', 'willpower', 'temperament'] } },
  魔法师: { all: 1, fixed: { intelligence: 1 } },
  科技战士: { all: 1, fixed: { intelligence: 1 } },
  契约人: { all: 1, fixed: { temperament: 1 } },
  秘器师: { all: 1, fixed: { willpower: 1 } },
  传承人: { all: 1, fixed: { constitution: 1 } },
  超级使用者: { all: 2, fixed: {}, choice: { amount: 1, options: ALL_ATTR_KEYS } },
});

/** 属性提升里程碑：达到该职业等级的节点时，可额外分配两项属性提升。 */
export const ATTR_BOOST_SCHEDULE = Object.freeze({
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
export const CLASS_PASSIVE_GROWTH = Object.freeze({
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

export const FAREWELL_LEVEL = 5;
export const FAREWELL_BONUS = 20;

function growthLevel(value) {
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

/**
 * 升级自动成长状态随角色保存：
 *   { cls, baseLevel, choices: [{ level, attr }] }
 * baseLevel 是开始自动记账时的等级（建卡为 1；旧角色迁移时为读取时的等级，不追溯）。
 * 升级到 L 时，记入 baseLevel+1 … L 每一级的提升；自选尚未选的等级会提示玩家在属性成长页选择。
 */
export function normalizeTalentGrowth(raw, profile = {}) {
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
  // 旧角色/旧备份首次进入新版本：从当前职业与等级开始记账，不会擅自补发过去的等级。
  return { cls: currentClass, baseLevel: Math.max(1, growthLevel(profile.level)), choices: [] };
}

/**
 * 按当前职业、等级和已做选择，重建属性的自动升级成长项。
 * 自动项在天赋构成里按属性聚合为只读项目（不存流水）；每次调用都幂等，
 * 等级下调或改职业时会移除超出范围的自动项，手填的天赋项不受影响。
 */
export function reconcileTalentGrowth(character) {
  if (!character || typeof character !== 'object') return character;
  if (!character.talentGrowth || typeof character.talentGrowth !== 'object' || Array.isArray(character.talentGrowth)) {
    character.talentGrowth = normalizeTalentGrowth(null, character.profile || {});
  }
  const tracking = character.talentGrowth;
  const clsName = character.profile && typeof character.profile.cls === 'string' ? character.profile.cls : '';
  if (tracking.cls !== clsName) {
    tracking.cls = clsName;
    tracking.choices = [];
    tracking.boosts = [];
  }
  const baseLevel = Math.max(1, Math.floor(Number(tracking.baseLevel) || 1));
  tracking.baseLevel = baseLevel;
  const rule = TALENT_GROWTH_RULES[clsName] || null;
  const currentLevel = growthLevel(character.profile && character.profile.level);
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

  if (!character.attributes || typeof character.attributes !== 'object') return character;
  for (const def of ATTR_DEFS) {
    const attr = character.attributes[def.key];
    if (!attr || typeof attr !== 'object') continue;
    if (Array.isArray(attr.talentItems)) attr.talentItems = attr.talentItems.filter(item => !(item && item.auto === true));
    if (Array.isArray(attr.extraItems)) attr.extraItems = attr.extraItems.filter(item => !(item && item.auto === true));
  }
  if (character.special && typeof character.special === 'object') {
    for (const key of SPECIAL_KEYS) {
      if (Array.isArray(character.special[key])) {
        character.special[key] = character.special[key].filter(item => !(item && item.auto === true));
      }
    }
  }

  // 1) 既有常规升级天赋自动项（基础 + 已选自选）。
  if (rule && levelCount > 0) {
    const levelRangeText = levelCount === 1 ? `Lv.${topLevel}` : `Lv.${baseLevel + 1}–Lv.${topLevel}（×${levelCount}）`;
    for (const def of ATTR_DEFS) {
      const attr = character.attributes[def.key];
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
        const attr = character.attributes[attrKey];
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
      const attr = character.attributes[attrKey];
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
      const attr = character.attributes[attrKey];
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
    if (!character.special || typeof character.special !== 'object') character.special = {};
    for (const sp of passive.specials) {
      if (!Array.isArray(character.special[sp.key])) character.special[sp.key] = [];
      character.special[sp.key].push({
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
    const attr = character.attributes[tracking.farewell.attr];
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

  if (!Array.isArray(tracking.boosts) || !tracking.boosts.length) delete tracking.boosts;
  if (!tracking.farewell || !tracking.farewell.attr) delete tracking.farewell;

  // 5) 告别平凡：最高属性唯一且无更早待选阻塞时自动选定并写入超凡项，无需玩家手动点选。
  if (!tracking.farewell || !tracking.farewell.attr) {
    if (topLevel >= FAREWELL_LEVEL && baseLevel < FAREWELL_LEVEL
      && !hasEarlierUnfinishedForFarewell(character, tracking, baseLevel, topLevel)) {
      const derived = formulaTools.deriveCharacter(character, {
        reference: REFERENCE,
        skillCosts: analyzeSkillCosts(character),
        skillBonuses: skillTools.collectSkillBonuses(character, SKILL_PROFESSIONS),
      });
      const totals = {};
      let highest = -Infinity;
      for (const def of ATTR_DEFS) {
        const total = round(num(derived && derived.attrs && derived.attrs[def.key] ? derived.attrs[def.key].total : 0));
        totals[def.key] = total;
        if (total > highest) highest = total;
      }
      const highestAttrs = ATTR_DEFS.filter(def => Math.abs(totals[def.key] - highest) < 1e-9).map(def => def.key);
      if (highestAttrs.length === 1) {
        const attrKey = highestAttrs[0];
        tracking.farewell = { attr: attrKey };
        const attr = character.attributes && character.attributes[attrKey];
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
  }

  return character;
}

/** 当前还有多少次升级自选天赋待选择；没有待选时返回 null。 */
export function talentGrowthStatus(character) {
  if (!character || !character.talentGrowth) return null;
  const tracking = character.talentGrowth;
  const rule = TALENT_GROWTH_RULES[tracking.cls];
  if (!rule || !rule.choice) return null;
  const baseLevel = Math.max(1, Math.floor(Number(tracking.baseLevel) || 1));
  const topLevel = Math.max(baseLevel, growthLevel(character.profile && character.profile.level));
  const totalLevels = topLevel - baseLevel;
  if (totalLevels <= 0) return null;
  const validChoices = (Array.isArray(tracking.choices) ? tracking.choices : []).filter(entry =>
    entry && Number.isInteger(entry.level) && entry.level > baseLevel && entry.level <= topLevel && rule.choice.options.includes(entry.attr));
  const chosen = new Set(validChoices.map(entry => entry.level));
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

/** 为最早一次尚未选择的升级选定属性并刷新自动成长项。 */
export function chooseTalentGrowth(character, attr) {
  const status = talentGrowthStatus(character);
  if (!status) return { ok: false, reason: 'no_pending_choice' };
  if (!status.options.includes(attr)) return { ok: false, reason: 'invalid_attribute' };
  const level = status.nextLevel;
  character.talentGrowth.choices = (character.talentGrowth.choices || []).filter(entry => entry.level !== level);
  character.talentGrowth.choices.push({ level, attr });
  reconcileTalentGrowth(character);
  return { ok: true, level, attr, pending: talentGrowthStatus(character) };
}

function trackingOf(character) {
  if (character.talentGrowth && typeof character.talentGrowth === 'object' && !Array.isArray(character.talentGrowth)) {
    return character.talentGrowth;
  }
  return normalizeTalentGrowth(null, character.profile || {});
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
export function snapshotTalentsAtLevel(character, targetLevel) {
  const c = character && typeof character === 'object' ? character : {};
  const tracking = trackingOf(c);
  const clsName = c.profile && typeof c.profile.cls === 'string' && c.profile.cls
    ? c.profile.cls
    : (typeof tracking.cls === 'string' ? tracking.cls : '');
  const rule = TALENT_GROWTH_RULES[clsName] || null;
  const baseLevel = baseLevelOf(tracking);
  const target = Math.max(0, Math.floor(Number(targetLevel) || 0));
  const boosts = (Array.isArray(tracking.boosts) ? tracking.boosts : []).map(normalizeBoostEntry).filter(Boolean);
  const choices = Array.isArray(tracking.choices) ? tracking.choices : [];
  const snapshot = {};
  for (const def of ATTR_DEFS) {
    const attr = c.attributes && c.attributes[def.key];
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
export function pendingAttrBoost(character) {
  if (!character || typeof character !== 'object') return null;
  const tracking = trackingOf(character);
  const clsName = character.profile && typeof character.profile.cls === 'string' ? character.profile.cls : '';
  const schedule = Array.isArray(ATTR_BOOST_SCHEDULE[clsName]) ? ATTR_BOOST_SCHEDULE[clsName] : [];
  if (!schedule.length) return null;
  const baseLevel = baseLevelOf(tracking);
  const topLevel = Math.max(baseLevel, growthLevel(character.profile && character.profile.level));
  const confirmed = confirmedBoostLevels(tracking);
  const eligible = schedule
    .filter(m => (m.level === 1 ? baseLevel <= 1 : m.level > baseLevel) && m.level <= topLevel)
    .slice()
    .sort((a, b) => a.level - b.level);
  const remaining = eligible.filter(m => !confirmed.has(m.level));
  if (!remaining.length) return null;
  const next = remaining[0];
  const choiceStatus = talentGrowthStatus(character);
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
export function chooseAttrBoost(character, attrs) {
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
  return {
    ok: true,
    level: pending.level,
    bonus: pending.bonus,
    attrs: [first, second],
    snapshot,
    pending: pendingAttrBoost(character),
  };
}

/** 5 级【告别平凡】之前是否仍有未完成的常规自选天赋 / 属性提升。 */
function hasEarlierUnfinishedForFarewell(character, tracking, baseLevel, topLevel) {
  const choiceStatus = talentGrowthStatus(character);
  if (choiceStatus && choiceStatus.nextLevel !== null && choiceStatus.nextLevel <= FAREWELL_LEVEL) return true;
  const clsName = character.profile && typeof character.profile.cls === 'string' ? character.profile.cls : '';
  const schedule = Array.isArray(ATTR_BOOST_SCHEDULE[clsName]) ? ATTR_BOOST_SCHEDULE[clsName] : [];
  const confirmed = confirmedBoostLevels(tracking);
  for (const milestone of schedule) {
    if (milestone.level > FAREWELL_LEVEL) continue;
    const triggered = (milestone.level === 1 ? baseLevel <= 1 : milestone.level > baseLevel) && milestone.level <= topLevel;
    if (triggered && !confirmed.has(milestone.level)) {
      return true;
    }
  }
  return false;
}

/** 当前可选的告别平凡（5 级超凡属性）；没有待选时返回 null。 */
export function pendingFarewell(character) {
  if (!character || typeof character !== 'object') return null;
  const tracking = trackingOf(character);
  const baseLevel = baseLevelOf(tracking);
  const topLevel = Math.max(baseLevel, growthLevel(character.profile && character.profile.level));
  if (!(topLevel >= FAREWELL_LEVEL && baseLevel < FAREWELL_LEVEL)) return null;
  if (tracking.farewell && tracking.farewell.attr) return null;
  const derived = computeDerived(character);
  const totals = {};
  let highest = -Infinity;
  for (const def of ATTR_DEFS) {
    const total = round(num(derived && derived.attributes && derived.attributes[def.key] ? derived.attributes[def.key].total : 0));
    totals[def.key] = total;
    if (total > highest) highest = total;
  }
  const highestAttrs = ATTR_DEFS.filter(def => Math.abs(totals[def.key] - highest) < 1e-9).map(def => def.key);
  const blockedByEarlier = hasEarlierUnfinishedForFarewell(character, tracking, baseLevel, topLevel);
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
export function chooseFarewell(character, attr) {
  if (!character || typeof character !== 'object') return { ok: false, reason: 'invalid_character' };
  const tracking = character.talentGrowth && typeof character.talentGrowth === 'object' && !Array.isArray(character.talentGrowth)
    ? character.talentGrowth
    : trackingOf(character);
  if (!character.talentGrowth) character.talentGrowth = tracking;
  const baseLevel = baseLevelOf(tracking);
  const topLevel = Math.max(baseLevel, growthLevel(character.profile && character.profile.level));
  if (topLevel < FAREWELL_LEVEL) return { ok: false, reason: 'level_too_low' };
  if (typeof attr !== 'string' || !ATTR_LABEL[attr]) return { ok: false, reason: 'invalid_attribute' };
  tracking.farewell = { attr };
  reconcileTalentGrowth(character);
  return { ok: true, attr };
}

export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function round(n) {
  const r = Math.round((num(n) + Number.EPSILON) * 100) / 100;
  return Object.is(r, -0) ? 0 : r;
}

function sum(list) {
  return round(list.reduce((acc, item) => acc + num(item), 0));
}

function sumValues(list) {
  return sum(list.map(item => item.value));
}

/** 当前可消耗的生命值/精神力：null 表示未消耗、始终跟随当前上限。 */
export function normalizeCurrentVital(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, n);
}

export function resolveCurrentVital(raw, max) {
  const ceiling = round(Math.max(0, num(max)));
  if (raw === null || raw === undefined || raw === '') return ceiling;
  const n = Number(raw);
  if (!Number.isFinite(n)) return ceiling;
  return round(Math.min(ceiling, Math.max(0, n)));
}

export function parseLevel(value) {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(0, n) : 0;
}

/**
 * Return the derived numbers used by the browser card, in a stable JSON-friendly shape.
 * This is a calculation service only: it never rolls dice or decides rule outcomes.
 */
export function computeDerived(character) {
  const skillCosts = analyzeSkillCosts(character);
  const skillBonuses = skillTools.collectSkillBonuses(character, SKILL_PROFESSIONS);
  const raw = formulaTools.deriveCharacter(character, { reference: REFERENCE, skillCosts, skillBonuses });
  const attrs = {};
  for (const def of ATTR_DEFS) {
    const src = raw.attrs[def.key];
    const attr = { label: def.label, talent: src.talent, extra: src.extra, total: src.total };
    if (src.transcendent) {
      attr.transcendent = true;
      attr.dice = 'D100';
    }
    if (src.penalty) attr.penalty = src.penalty;
    if (src.skillBonus) attr.skillBonus = src.skillBonus;
    attrs[def.key] = attr;
  }
  const cls = CLASS_BY_NAME[character.profile && character.profile.cls] || null;
  const intelligence = raw.intelligence;
  attrs.intelligence.consumable = raw.attrs.intelligence.consumable;
  attrs.intelligence.max = raw.attrs.intelligence.max;
  attrs.intelligence.current = raw.attrs.intelligence.current;
  const hp = { ...raw.hp };
  hp.talentLabel = cls ? cls.hpTalent.map(k => ATTR_LABEL[k] + '天赋').join(' + ') : null;
  const sp = { ...raw.sp };
  sp.talentLabel = cls ? cls.spTalent.map(k => ATTR_LABEL[k] + '天赋').join(' + ') : null;
  const specials = {};
  for (const key of SPECIAL_KEYS) specials[key] = raw.specials[key];
  const customAttrs = (character.customAttrs || []).map((attr, index) => ({
    index,
    name: attr.name || `自定义属性${index + 1}`,
    total: raw.customTotals[index],
  }));

  return {
    attributes: attrs,
    hp,
    sp,
    intelligence,
    qi: raw.qi,
    transcendentAttr: raw.transcendentAttr,
    specials: Object.fromEntries(Object.entries(specials).map(([key, total]) => [key, {
      label: SPECIAL_LABELS[key], total,
      ...(raw.skillBonuses.specials[key] ? { skillBonus: raw.skillBonuses.specials[key] } : {}),
    }])),
    customAttrs,
    class: raw.class,
    subclass: (character.profile && character.profile.subclass) || '',
    origin: (character.profile && character.profile.origin) || '',
    level: raw.level,
    skillCosts: {
      hp: raw.skillCosts.hp, sp: raw.skillCosts.sp, attributePenalties: raw.skillCosts.attributePenalties,
      groups: raw.skillCosts.groups, unknown: raw.skillCosts.unknown,
    },
    skillBonuses: {
      attributes: raw.skillBonuses.attributes, specials: raw.skillBonuses.specials, customs: raw.skillBonuses.customs,
      hp: raw.skillBonuses.hp, sp: raw.skillBonuses.sp, qi: raw.skillBonuses.qi, rows: skillBonuses.rows,
    },
    resources: raw.resources,
    counts: raw.counts,
    activeSkills: raw.activeSkills,
    referenceValues: raw.referenceValues,
    formulas: raw.formulas,
  };
}
