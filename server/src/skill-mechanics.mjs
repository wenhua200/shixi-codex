// Per-profession loadout limits and real skill costs (shared rules data; mirrors browser-side helpers).
import { getSkillProfession, SKILL_SCHEMA } from './skill-schema.mjs';

export const SKILL_MECHANICS = SKILL_SCHEMA.mechanics || {};
export const MAGIC_BASES = Array.isArray(SKILL_MECHANICS.magicBases) ? SKILL_MECHANICS.magicBases : [];
const MAGIC_BY_CODE = Object.fromEntries(MAGIC_BASES.map(base => [base.code, base]));
export const TERMINAL = SKILL_MECHANICS.terminal || { minLevel: 2, defaultSlots: 4 };

export const DEFAULT_SKILL_SETTINGS = Object.freeze({ magicBase: 'other', terminalSlots: null, magicBonus: null });

/** Build a fresh settings object (the mage-kit fields contain arrays and a marker object). */
export function defaultSkillSettings() {
  return { magicBase: 'other', terminalSlots: null, magicBonus: null, magicBaseSpells: [], magicCore: null, magicMarkers: [] };
}

export const EQUIP_LIMITED_CODES = new Set(['wuzhe', 'mofa', 'keji', 'yineng']);
const ATTR_COST_UNITS = { 力量: 'strength', 敏捷: 'agility', 体质: 'constitution', 智力: 'intelligence', 气质: 'temperament', 意志: 'willpower', 感知: 'perception' };
const SPIRIT_UNITS = new Set(['精神力', '魂力']);
const LIFE_UNITS = new Set(['生命值', '生命']);
const COST_UNITS = ['精神力', '魂力', '生命值', '生命', '力量', '敏捷', '体质', '智力', '气质', '意志', '感知'];

function positive(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function roundCost(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

export function magicBaseFor(character) {
  const code = character && character.skillSettings && character.skillSettings.magicBase;
  return MAGIC_BY_CODE[code] || MAGIC_BY_CODE.other || { code: 'other', label: '其他 / 未定底板', bonus: 0 };
}

/**
 * Extra spell slots granted by the base. The legacy/common base presets remain the
 * initial value, but the player can fill any integer 0–99; once set it no longer changes
 * with the base label and is never capped by the preset.
 */
export function magicBonusFor(character) {
  const raw = character && character.skillSettings ? character.skillSettings.magicBonus : null;
  if (Number.isInteger(raw) && raw >= 0 && raw <= 99) return raw;
  return Math.max(0, Number(magicBaseFor(character).bonus) || 0);
}

/** Ordinary (non-core) markers equipped at once: normally 5; 解构学派 Lv.9+ has 高等基盘构造学 for 7. */
export function magicMarkerCapacity(character) {
  const level = classLevel(character, '魔法师');
  const subclass = character && character.profile ? String(character.profile.subclass || '') : '';
  return level >= 9 && subclass === '解构学派' ? 7 : 5;
}

export function countEquippedMarkers(character) {
  const settings = character && character.skillSettings;
  return (Array.isArray(settings && settings.magicMarkers) ? settings.magicMarkers : []).filter(marker => marker && marker.equipped !== false).length;
}

export function classLevel(character, expectedClass) {
  if (!character || !character.profile || character.profile.cls !== expectedClass) return 0;
  const n = Number(character.profile.level);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}

export function skillCategoryOf(skill) {
  return skill && skill.professionCode === 'yineng' && skill.skillCategory === 'exclusive' ? 'exclusive' : 'general';
}

/**
 * Parse the human-readable cost columns (代偿 / 铸造魂力) into actual payment parts.
 * Recognized units: 精神力/魂力, 生命/生命值, and the seven attribute names.
 * "最多 N 精神力" is preserved as a variable spirit maximum instead of charging N blindly.
 */
export function parseCostText(raw, { kind = 'contract' } = {}) {
  const out = { sp: 0, hp: 0, spVariableMax: 0, hpVariableMax: 0, attributes: {}, unknown: [] };
  const text = String(raw ?? '').replace(/\r/g, '').replace(/，/g, ',').replace(/；/g, ';').replace(/：/g, ':').replace(/\u3000/g, ' ');
  const pieces = text.split(/[\n,;]+/).map(piece => piece.trim()).filter(Boolean);
  for (const piece of pieces) {
    let s = piece.replace(/\s+/g, '');
    if (!s || /^(无|无代价|0|零|-|—)$/.test(s)) continue;
    let variable = false;
    if (/^(最多|至多|最高)/.test(s)) { variable = true; s = s.replace(/^(最多|至多|最高)(?:可|为|能)?/, ''); }
    let amount = null; let unit = null; let match = null;
    const unitPattern = COST_UNITS.join('|');
    if ((match = s.match(new RegExp(`^(\\d+(?:\\.\\d+)?)(?:点)?(${unitPattern})$`)))) { amount = Number(match[1]); unit = match[2]; }
    else if ((match = s.match(new RegExp(`^(${unitPattern}):?(\\d+(?:\\.\\d+)?)(?:点)?$`)))) { unit = match[1]; amount = Number(match[2]); }
    else if (kind === 'forge' && /^\d+(?:\.\d+)?$/.test(s)) { amount = Number(s); unit = '魂力'; }
    if (amount === null || !Number.isFinite(amount) || amount < 0) { out.unknown.push(piece); continue; }
    if (variable) {
      if (kind === 'contract' && SPIRIT_UNITS.has(unit)) out.spVariableMax += amount;
      else if (kind === 'contract' && LIFE_UNITS.has(unit)) out.hpVariableMax += amount;
      else out.unknown.push(piece);
      continue;
    }
    if (SPIRIT_UNITS.has(unit)) out.sp += amount;
    else if (LIFE_UNITS.has(unit)) out.hp += amount;
    else if (ATTR_COST_UNITS[unit]) out.attributes[ATTR_COST_UNITS[unit]] = (out.attributes[ATTR_COST_UNITS[unit]] || 0) + amount;
    else out.unknown.push(piece);
  }
  return out;
}

/**
 * All actual deductions implied by the character's current owned skills.
 * These are not one-off saved transactions: removing/editing a skill recalculates the committed cost,
 * and official/library additions are rejected before insertion when the character cannot afford them.
 */
export function analyzeSkillCosts(character) {
  const result = {
    sp: 0, hp: 0, attributePenalties: {},
    groups: { contract: { sp: 0, hp: 0 }, forge: { sp: 0, hp: 0 } }, unknown: [],
  };
  for (const skill of (character && Array.isArray(character.skills) ? character.skills : [])) {
    if (!skill || typeof skill !== 'object') continue;
    const fields = skill.fields && typeof skill.fields === 'object' ? skill.fields : {};
    if (skill.professionCode === 'qiyue') {
      const parsed = parseCostText(fields['代偿'], { kind: 'contract' });
      const chosen = Math.min(parsed.spVariableMax + parsed.hpVariableMax, positive(skill.costChoice));
      const chosenSp = Math.min(chosen, parsed.spVariableMax);
      const chosenHp = Math.min(chosen - chosenSp, parsed.hpVariableMax);
      const spirit = parsed.sp + chosenSp;
      const life = parsed.hp + chosenHp;
      result.sp += spirit; result.hp += life;
      result.groups.contract.sp += spirit; result.groups.contract.hp += life;
      for (const [key, amount] of Object.entries(parsed.attributes)) result.attributePenalties[key] = (result.attributePenalties[key] || 0) + amount;
      if (parsed.unknown.length) result.unknown.push({ skillId: skill.id, skillName: skill.name, field: '代偿', parts: parsed.unknown });
    } else if (skill.professionCode === 'miqi') {
      const parsed = parseCostText(fields['铸造魂力'], { kind: 'forge' });
      result.sp += parsed.sp; result.hp += parsed.hp;
      result.groups.forge.sp += parsed.sp; result.groups.forge.hp += parsed.hp;
      for (const [key, amount] of Object.entries(parsed.attributes)) result.attributePenalties[key] = (result.attributePenalties[key] || 0) + amount;
      if (parsed.unknown.length) result.unknown.push({ skillId: skill.id, skillName: skill.name, field: '铸造魂力', parts: parsed.unknown });
    }
  }
  result.sp = roundCost(result.sp); result.hp = roundCost(result.hp);
  for (const key of Object.keys(result.attributePenalties)) result.attributePenalties[key] = roundCost(result.attributePenalties[key]);
  for (const group of Object.values(result.groups)) { group.sp = roundCost(group.sp); group.hp = roundCost(group.hp); }
  return result;
}

/**
 * Capacity for skills that can be toggled "装配" (武者/魔法师/科技战士 and 异能者通用灵术).
 * 武者 -> 武者等级; 魔法师 -> 魔法师等级 + 基盘底板加值; 科技战士 -> 终端栏位容量（2级起，默认4）;
 * 异能者通用灵术 -> floor(异能者等级 / 2). Return null for professions without an equip-slot mechanism.
 */
export function equipCapacity(character, professionCode, category = 'general') {
  const def = getSkillProfession(professionCode);
  if (!def) return null;
  const level = classLevel(character, def.name);
  if (professionCode === 'wuzhe') return level;
  if (professionCode === 'mofa') return Math.max(0, level + magicBonusFor(character));
  if (professionCode === 'keji') {
    if (level < TERMINAL.minLevel) return 0;
    const raw = character.skillSettings && character.skillSettings.terminalSlots;
    return Number.isInteger(raw) ? Math.max(0, raw) : Math.max(0, Number(TERMINAL.defaultSlots) || 4);
  }
  if (professionCode === 'yineng') {
    if (category === 'exclusive') return level >= 3 ? Math.floor(level / 2) : 0;
    return level >= 4 ? Math.floor(level / 2) : 0;
  }
  return null;
}

export function countEquipped(character, professionCode, category = 'general') {
  return (character.skills || []).filter(skill => skill && skill.professionCode === professionCode
    && !skill.grantedBy
    && (professionCode !== 'yineng' || skillCategoryOf(skill) === category)
    && (category === 'exclusive' || skill.equipped !== false)).length;
}

/** Default `equipped` for a newly learned skill. Extra 武者/魔法师/预存 or 通用灵术 are kept as not-equipped. */
export function autoEquipForNewSkill(character, skill) {
  if (skill && skill.grantedBy) return true;
  if (!skill || !skill.professionCode) return true;
  if (!EQUIP_LIMITED_CODES.has(skill.professionCode)) return true;
  const def = getSkillProfession(skill.professionCode);
  if (!def || character.profile.cls !== def.name) return true;
  const category = skill.professionCode === 'yineng' ? skillCategoryOf(skill) : 'general';
  if (category === 'exclusive') return true;
  const capacity = equipCapacity(character, skill.professionCode, category);
  return capacity !== null && countEquipped(character, skill.professionCode, category) < capacity;
}

export function exclusiveCount(character) {
  return (character.skills || []).filter(skill => skill && skill.professionCode === 'yineng' && skillCategoryOf(skill) === 'exclusive').length;
}
