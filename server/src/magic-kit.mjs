// Normalized data for a mage's spell base: editable slot bonus, core marker,
// modular markers, spells granted by the base/markers, and recorded effect categories.
// Markers are data-only reminders here: no arbitrary natural-language effect is auto-applied.
import { randomUUID } from 'node:crypto';
import { normalizeSkillFields } from './skill-schema.mjs';

export const MARKER_ENHANCEMENT_KINDS = Object.freeze(['grant', 'feature', 'casting']);
export const MARKER_ENHANCEMENT_LABELS = Object.freeze({
  grant: '给魔法的效果',
  feature: '加强特定特征的法术',
  casting: '影响施法本身的效果',
});

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

function freshId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

function idOr(value, prefix) {
  return typeof value === 'string' && value.length > 0 && value.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value) ? value : freshId(prefix);
}

/**
 * 旧数据迁移 helper：把历史 grant（magicBaseSpells / addedSpells 中的条目）提取为
 * 标准法术技能的字段。普通技能统一存放在 character.skills[] 中，不再有
 * source: 'official' 的只读特例；officialSkillId 仍保留用于溯源。
 */
export function normalizeGrantedSpell(raw) {
  if (!isObject(raw)) return null;
  const officialSkillId = typeof raw.officialSkillId === 'string' && raw.officialSkillId.trim()
    ? raw.officialSkillId.trim().slice(0, 160) : '';
  return {
    id: idOr(raw.id, 'grant'),
    name: text(raw.name).trim(),
    fields: normalizeSkillFields('mofa', raw.fields),
    notes: text(raw.notes),
    equipped: raw.equipped !== false,
    favorite: raw.favorite === true,
    ...(officialSkillId ? { officialSkillId } : {}),
  };
}

/**
 * 规范化技能与标志物/基盘底板的绑定关系。
 * 合法形态：{ kind: 'base' } | { kind: 'core' | 'marker', markerId }；否则返回 null。
 */
export function normalizeGrantedBy(raw) {
  if (!isObject(raw)) return null;
  if (raw.kind === 'base') return { kind: 'base' };
  if (raw.kind === 'core' || raw.kind === 'marker') {
    const markerId = typeof raw.markerId === 'string' ? raw.markerId.trim() : '';
    if (!markerId || markerId.length > 120) return null;
    return { kind: raw.kind, markerId };
  }
  return null;
}

/**
 * 根据 skill.grantedBy 与 character.skillSettings 解析绑定归属：
 * 返回 { kind, markerId, name, active } 或 null（归属不存在/未绑定）。
 */
export function resolveGrantedOwner(character, skill) {
  const by = normalizeGrantedBy(skill && skill.grantedBy);
  if (!by) return null;
  if (by.kind === 'base') {
    return { kind: 'base', markerId: '', name: '法术基盘底板', active: true };
  }
  const settings = isObject(character && character.skillSettings) ? character.skillSettings : {};
  if (by.kind === 'core') {
    const core = isObject(settings.magicCore) ? settings.magicCore : null;
    if (!core) return null;
    return { kind: 'core', markerId: core.id, name: core.name || '核心标志物', active: true };
  }
  const markers = Array.isArray(settings.magicMarkers) ? settings.magicMarkers : [];
  const marker = markers.find(m => isObject(m) && m.id === by.markerId);
  if (!marker) return null;
  return {
    kind: 'marker',
    markerId: marker.id,
    name: marker.name || '未命名标志物',
    active: marker.equipped !== false,
  };
}

export function normalizeMarkerEnhancement(raw) {
  if (!isObject(raw)) return null;
  const kind = MARKER_ENHANCEMENT_KINDS.includes(raw.kind) ? raw.kind
    : raw.kind === 'tag' || raw.kind === 'spell' ? 'feature'
    : '';
  return {
    id: idOr(raw.id, 'enh'),
    kind,
    target: text(raw.target),
    effect: text(raw.effect),
  };
}

/** A marker can carry added spells and any number of categorised effect records. */
export function normalizeMagicMarker(raw) {
  if (!isObject(raw)) return null;
  return {
    id: idOr(raw.id, 'marker'),
    name: text(raw.name),
    quality: text(raw.quality),
    description: text(raw.description),
    equipped: raw.equipped !== false,
    addedSpells: Array.isArray(raw.addedSpells) ? raw.addedSpells.map(normalizeGrantedSpell).filter(Boolean) : [],
    enhancements: Array.isArray(raw.enhancements) ? raw.enhancements.map(normalizeMarkerEnhancement).filter(Boolean) : [],
    notes: text(raw.notes),
    ...(typeof raw.officialItemId === 'string' && raw.officialItemId ? { officialItemId: raw.officialItemId.slice(0, 160) } : {}),
  };
}

/** Normalize the extended mage-kit fields of skillSettings (other professions simply carry empty defaults). */
export function normalizeMagicKitSettings(rawSettings) {
  const src = isObject(rawSettings) ? rawSettings : {};
  const core = normalizeMagicMarker(src.magicCore);
  if (core) core.equipped = true; // The base's central marker is always mounted while recorded.
  return {
    magicBonus: Number.isInteger(src.magicBonus) && src.magicBonus >= 0 && src.magicBonus <= 99 ? src.magicBonus : null,
    magicBaseSpells: Array.isArray(src.magicBaseSpells) ? src.magicBaseSpells.map(normalizeGrantedSpell).filter(Boolean) : [],
    magicCore: core,
    magicMarkers: Array.isArray(src.magicMarkers) ? src.magicMarkers.map(normalizeMagicMarker).filter(Boolean) : [],
  };
}

export function defaultMagicKitSettings() {
  return { magicBonus: null, magicBaseSpells: [], magicCore: null, magicMarkers: [] };
}

/**
 * 当前可用的标志物/核心/底板给予法术：统一从 character.skills 中筛选带 grantedBy
 * 且所属标志物处于装载状态（active === true）的技能。注意 skill.equipped 只控制
 * 列表置顶，不影响绑定技能是否生效。
 *
 * 兼容兜底：调用方直接传入未 normalizeCharacter 的旧 fixture 且旧数组非空时，
 * 读取 magicBaseSpells / magicCore.addedSpells / magicMarkers[].addedSpells，按 id 去重。
 */
export function activeGrantedSpells(character) {
  const settings = isObject(character && character.skillSettings) ? character.skillSettings : {};
  const out = [];
  const seenIds = new Set();
  const skills = Array.isArray(character && character.skills) ? character.skills : [];
  for (const skill of skills) {
    if (!isObject(skill)) continue;
    if (!normalizeGrantedBy(skill.grantedBy)) continue;
    if (typeof skill.id === 'string' && skill.id) seenIds.add(skill.id);
    const owner = resolveGrantedOwner(character, skill);
    if (!owner || owner.active !== true) continue;
    out.push({ ...skill, grantedBy: owner });
  }
  const pushLegacy = (rawGrant, owner) => {
    const spell = normalizeGrantedSpell(rawGrant);
    if (!spell || spell.equipped === false) return;
    if (spell.id && seenIds.has(spell.id)) return;
    if (spell.id) seenIds.add(spell.id);
    out.push({ ...spell, grantedBy: owner });
  };
  for (const spell of Array.isArray(settings.magicBaseSpells) ? settings.magicBaseSpells : []) {
    pushLegacy(spell, { kind: 'base', markerId: '', name: '法术基盘底板', active: true });
  }
  if (isObject(settings.magicCore)) {
    const core = settings.magicCore;
    for (const spell of Array.isArray(core.addedSpells) ? core.addedSpells : []) {
      pushLegacy(spell, { kind: 'core', markerId: core.id, name: core.name || '核心标志物', active: true });
    }
  }
  for (const marker of Array.isArray(settings.magicMarkers) ? settings.magicMarkers : []) {
    if (!isObject(marker) || marker.equipped === false) continue;
    for (const spell of Array.isArray(marker.addedSpells) ? marker.addedSpells : []) {
      pushLegacy(spell, { kind: 'marker', markerId: marker.id, name: marker.name || '未命名标志物', active: true });
    }
  }
  return out;
}
