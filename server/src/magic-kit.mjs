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

/** One spell granted by a marker/base. Official links keep the catalog id; the cached fields make exports readable offline. */
export function normalizeGrantedSpell(raw) {
  if (!isObject(raw)) return null;
  const officialSkillId = typeof raw.officialSkillId === 'string' && raw.officialSkillId.trim()
    ? raw.officialSkillId.trim().slice(0, 160) : '';
  const source = raw.source === 'official' || (!raw.source && officialSkillId) ? 'official' : 'custom';
  return {
    id: idOr(raw.id, 'grant'),
    source,
    name: text(raw.name).trim(),
    fields: normalizeSkillFields('mofa', raw.fields),
    notes: text(raw.notes),
    equipped: raw.equipped !== false,
    favorite: raw.favorite === true,
    ...(officialSkillId ? { officialSkillId } : {}),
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
 * Everything currently available to cast without occupying one of the normal spell slots:
 * base-granted spells, the core marker's spells and the spells of equipped ordinary markers.
 * This is a pure data projection; no dice or spell resolution is performed.
 */
export function activeGrantedSpells(character) {
  const settings = isObject(character && character.skillSettings) ? character.skillSettings : {};
  const out = [];
  const push = (spell, owner) => {
    if (!spell || !isObject(spell)) return;
    out.push({ ...spell, grantedBy: owner });
  };
  for (const spell of Array.isArray(settings.magicBaseSpells) ? settings.magicBaseSpells : []) push(spell, { kind: 'base', name: '法术基盘底板' });
  if (isObject(settings.magicCore)) {
    const core = settings.magicCore;
    for (const spell of Array.isArray(core.addedSpells) ? core.addedSpells : []) push(spell, { kind: 'core', id: core.id, name: core.name || '核心标志物' });
  }
  for (const marker of Array.isArray(settings.magicMarkers) ? settings.magicMarkers : []) {
    if (!isObject(marker) || marker.equipped === false) continue;
    for (const spell of Array.isArray(marker.addedSpells) ? marker.addedSpells : []) push(spell, { kind: 'marker', id: marker.id, name: marker.name || '未命名标志物' });
  }
  return out.filter(spell => spell.equipped !== false);
}
