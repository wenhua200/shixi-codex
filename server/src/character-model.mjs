// Server-side canonical character shape. Mirrors the browser's local model so that
// editing tools and plugins can send partial or complete characters safely.
import { randomUUID } from 'node:crypto';
import { ATTR_DEFS, SPECIAL_KEYS, normalizeTalentGrowth, reconcileTalentGrowth, normalizeCurrentVital, computeDerived } from './rules.mjs';
import { getSkillProfession, normalizeSkillFields, skillTypeFor } from './skill-schema.mjs';
import { MAGIC_BASES, DEFAULT_SKILL_SETTINGS, defaultSkillSettings } from './skill-mechanics.mjs';
import { normalizeMagicKitSettings, normalizeGrantedBy, normalizeGrantedSpell } from './magic-kit.mjs';
import formulaTools from '../../src/formula-tools.js';
import skillTools from '../../src/skill-tools.js';
import itemTools from '../../src/item-tools.js';

export const APP_ID = 'shixi-codex';
export const SCHEMA_VERSION = 1;

export const RESOURCE_DEFS = [
  { id: 'coin', name: '时空币' },
  { id: 'inspiration', name: '灵感' },
  { id: 'contacts', name: '人脉' },
  { id: 'grudge', name: '怨缠' },
  { id: 'wonder', name: '奇遇' },
  { id: 'clue', name: '线索' },
  { id: 'renown', name: '声望' },
  { id: 'custom1', name: '自定义资源1', custom: true },
  { id: 'custom2', name: '自定义资源2', custom: true },
  { id: 'custom3', name: '自定义资源3', custom: true },
];

const PROFILE_TEXT_FIELDS = ['name', 'player', 'gender', 'race', 'age', 'origin', 'cls', 'subclass', 'role1', 'role2', 'appearance', 'background'];

const PROFILE_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
export const MAX_PROFILE_IMAGES = 30;

function nonNegativeInt(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function cropNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function clampCrop(value, min, max, fallback) {
  const n = value === null ? fallback : value;
  return Math.round(Math.min(max, Math.max(min, n)) * 10000) / 10000;
}

/** 裁剪参数仅在提供合法数值时保留；无有效字段返回 null（调用方省略该键）。 */
export function normalizeAvatarCrop(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const x = cropNumber(value.x);
  const y = cropNumber(value.y);
  const zoom = cropNumber(value.zoom);
  if (x === null && y === null && zoom === null) return null;
  return {
    x: clampCrop(x, -2, 2, 0),
    y: clampCrop(y, -2, 2, 0),
    zoom: clampCrop(zoom, 1, 4, 1),
  };
}

/** 立绘/头像元数据稀疏保存：只保留带安全 id 且 MIME 在白名单内的条目，最多 30 条。 */
export function normalizeAppearanceImages(value) {
  if (!Array.isArray(value)) return [];
  const result = [];
  const seen = new Set();
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    if (!isSafeId(entry.id, 120) || seen.has(entry.id)) continue;
    const mime = typeof entry.mime === 'string' ? entry.mime.trim().toLowerCase() : '';
    if (!PROFILE_IMAGE_MIMES.has(mime)) continue;
    seen.add(entry.id);
    result.push({
      id: entry.id,
      label: text(entry.label),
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

export function newId(prefix) {
  return `${prefix}_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
}

export function isSafeId(value, max = 96) {
  return typeof value === 'string' && value.length > 0 && value.length <= max && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
}

export function num(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function text(value) {
  return value === null || value === undefined ? '' : String(value);
}

function idOr(value, prefix) {
  return typeof value === 'string' && value.length > 0 && value.length <= 120 && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value) ? value : newId(prefix);
}

function lastValue(entries) {
  return entries.length ? entries[entries.length - 1].value : 0;
}

function normalizePairedItems(value, prefix = 'item') {
  if (!Array.isArray(value)) return [];
  return value.filter(v => v && typeof v === 'object').map(v => {
    const item = { id: idOr(v.id, prefix), name: text(v.name), value: num(v.value) };
    if (v.auto === true) {
      // 自动项保持只读标记，等待 reconcileTalentGrowth 清理后重建；不携带算式。
      item.auto = true;
    } else {
      const formula = formulaTools.normalizeFormula(v.formula);
      if (formula) item.formula = formula;
    }
    return item;
  });
}

function normalizeRecordTraits(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(v => v && typeof v === 'object').map(v => {
    const trait = {
      id: idOr(v.id, 'trait'), name: text(v.name), effect: text(v.effect), note: text(v.note),
      ...(typeof v.refId === 'string' && v.refId ? { refId: v.refId } : {}),
    };
    const linkageTargets = normalizeLinkageTargets(v.linkageTargets);
    if (linkageTargets) trait.linkageTargets = linkageTargets;
    return trait;
  });
}

const MAX_LINKAGE_TARGETS_LENGTH = 300;
const MAX_MUTED_LINKAGES = 200;

/** Sparse optional linkage targets: whitespace-only and absent values never add a key. */
function normalizeLinkageTargets(value) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, MAX_LINKAGE_TARGETS_LENGTH).trim();
}

function normalizeMutedLinkages(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  const seen = new Set();
  for (const entry of value) {
    if (typeof entry !== 'string') continue;
    const id = entry.trim();
    if (!id || id.length > 200 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_MUTED_LINKAGES) break;
  }
  return out;
}

const MAX_LINKAGE_SUMMARIES = 200;
const MAX_LINKAGE_SUMMARY_KEY = 200;
const MAX_LINKAGE_SUMMARY_VALUE = 160;

/** 稀疏规范化每条联动口诀的自定义摘要：trim 键值，丢弃非法项，并限制条数与长度。 */
export function normalizeLinkageSummaries(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  let count = 0;
  for (const [rawKey, rawValue] of Object.entries(raw)) {
    if (count >= MAX_LINKAGE_SUMMARIES) break;
    if (typeof rawValue !== 'string') continue;
    const key = rawKey.trim();
    const value = rawValue.trim();
    if (!key || key.length > MAX_LINKAGE_SUMMARY_KEY) continue;
    if (!value || value.length > MAX_LINKAGE_SUMMARY_VALUE) continue;
    if (Object.prototype.hasOwnProperty.call(out, key)) continue;
    out[key] = value;
    count += 1;
  }
  return out;
}

/** Keep player linkage settings on skills/granted spells without touching legacy cards. */
function normalizeLinkageFields(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const linkageTargets = normalizeLinkageTargets(raw.linkageTargets);
  if (linkageTargets) out.linkageTargets = linkageTargets;
  const mutedLinkages = normalizeMutedLinkages(raw.mutedLinkages);
  if (mutedLinkages.length) out.mutedLinkages = mutedLinkages;
  return out;
}

export function createBlankCharacter(name = '未命名角色') {
  const now = Date.now();
  const character = {
    app: APP_ID,
    schema: SCHEMA_VERSION,
    id: newId('char'),
    createdAt: now,
    updatedAt: now,
    talentGrowth: { cls: '', baseLevel: 1, choices: [] },
    currentHp: null,
    currentSp: null,
    currentIntelligence: null,
    currentQi: null,
    profile: {
      name: name || '未命名角色', player: '', gender: '', race: '', age: '', origin: '', cls: '', subclass: '', level: null, role1: '', role2: '', appearance: '', background: '',
    },
    journal: [], attributes: {}, extraHp: [], extraSp: [], extraQi: [], special: {}, customAttrs: [],
    knowledge: [], skills: [], skillSettings: defaultSkillSettings(), classCore: { description: '' }, customTraits: [], featureNotes: {},
    inventory: { backpack: [], warehouse: [] }, itemFormats: [], starterGear: itemTools.defaultStarterGear(), classGear: itemTools.defaultClassGear(), resources: [], relations: { allies: [], grudges: [] },
  };
  for (const def of ATTR_DEFS) {
    character.attributes[def.key] = {
      talentItems: [{ id: newId('talent'), name: '初始' + def.label, value: 0, fixed: true }],
      extraItems: [],
    };
  }
  for (const key of SPECIAL_KEYS) character.special[key] = [];
  for (let i = 0; i < 7; i += 1) character.customAttrs.push({ name: '自定义属性' + (i + 1), items: [] });
  character.resources = RESOURCE_DEFS.map(def => ({ id: def.id, name: def.name, entries: [] }));
  return character;
}

export function normalizeSkill(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const profession = getSkillProfession(raw.professionCode ?? raw.profession);
  if (profession) {
    const skill = {
      id: idOr(raw.id, 'skill'),
      name: text(raw.name),
      professionCode: profession.code,
      fields: normalizeSkillFields(profession.code, raw.fields),
      notes: text(raw.notes),
      favorite: Boolean(raw.favorite),
      equipped: raw.equipped !== false,
    };
    if (profession.code === 'yineng') skill.skillCategory = raw.skillCategory === 'exclusive' ? 'exclusive' : 'general';
    const choice = Number(raw.costChoice);
    if (raw.costChoice !== null && raw.costChoice !== undefined && raw.costChoice !== '' && Number.isFinite(choice) && choice >= 0) skill.costChoice = choice;
    if (typeof raw.officialSkillId === 'string' && raw.officialSkillId) skill.officialSkillId = raw.officialSkillId.slice(0, 160);
    const grantedBy = normalizeGrantedBy(raw.grantedBy);
    if (grantedBy) skill.grantedBy = grantedBy;
    // Player edits for recognised formulas and attribute bonuses; absent on untouched skills.
    Object.assign(skill, skillTools.normalizeEffectState(raw));
    Object.assign(skill, normalizeLinkageFields(raw));
    return skill;
  }
  // Compatibility for already-stored legacy API records. The browser no longer
  // accepts or displays this format; import rejects it explicitly.
  const skill = {
    id: idOr(raw.id, 'skill'),
    name: text(raw.name),
    effect: text(raw.effect),
    notes: text(raw.notes),
    tags: Array.isArray(raw.tags) ? raw.tags.map(text).join('、') : text(raw.tags),
    favorite: Boolean(raw.favorite),
  };
  if (typeof raw.officialSkillId === 'string' && raw.officialSkillId) skill.officialSkillId = raw.officialSkillId.slice(0, 160);
  Object.assign(skill, normalizeLinkageFields(raw));
  return skill;
}

export function skillHasAnyContent(skill) {
  if (!skill) return false;
  if (String(skill.name || '').trim()) return true;
  if (skill.professionCode) return Object.values(skill.fields || {}).some(value => String(value ?? '').trim() !== '');
  return Boolean(String(skill.effect || '').trim());
}

/**
 * Coerce arbitrary JSON into the exact character shape the web client expects.
 * Unknown properties are dropped; all arrays and nested records are rebuilt.
 */
export function normalizeCharacter(raw, fallbackName = '未命名角色') {
  const defaults = createBlankCharacter(fallbackName);
  const base = structuredClone(defaults);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  base.id = isSafeId(raw.id) ? raw.id : base.id;
  base.createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : base.createdAt;
  base.updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : base.updatedAt;
  const rawSettings = raw.skillSettings && typeof raw.skillSettings === 'object' && !Array.isArray(raw.skillSettings) ? raw.skillSettings : {};
  const allowedMagicBases = new Set(MAGIC_BASES.map(baseItem => baseItem.code));
  base.skillSettings = {
    magicBase: allowedMagicBases.has(rawSettings.magicBase) ? rawSettings.magicBase : DEFAULT_SKILL_SETTINGS.magicBase,
    terminalSlots: Number.isInteger(rawSettings.terminalSlots) && rawSettings.terminalSlots >= 0 && rawSettings.terminalSlots <= 99 ? rawSettings.terminalSlots : null,
    ...normalizeMagicKitSettings(rawSettings),
  };

  const rawProfile = raw.profile && typeof raw.profile === 'object' && !Array.isArray(raw.profile) ? raw.profile : {};
  base.profile = { name: fallbackName, player: '', gender: '', race: '', age: '', origin: '', cls: '', subclass: '', level: null, role1: '', role2: '', appearance: '', background: '', ...rawProfile };
  for (const key of PROFILE_TEXT_FIELDS) base.profile[key] = text(base.profile[key]);
  // 立绘与头像元数据为稀疏扩展字段：无有效值时不挂键，保持与旧角色文档/旧测试快照一致。
  delete base.profile.appearanceImages;
  delete base.profile.avatarImageId;
  delete base.profile.avatarCrop;
  delete base.profile.avatarUpdatedAt;
  const appearanceImages = normalizeAppearanceImages(rawProfile.appearanceImages);
  if (appearanceImages.length) base.profile.appearanceImages = appearanceImages;
  if (typeof rawProfile.avatarImageId === 'string' && isSafeId(rawProfile.avatarImageId, 120)) base.profile.avatarImageId = rawProfile.avatarImageId;
  const avatarCrop = normalizeAvatarCrop(rawProfile.avatarCrop);
  if (avatarCrop) base.profile.avatarCrop = avatarCrop;
  const rawAvatarUpdatedAt = rawProfile.avatarUpdatedAt;
  if (typeof rawAvatarUpdatedAt === 'number' || (typeof rawAvatarUpdatedAt === 'string' && rawAvatarUpdatedAt.trim() !== '')) {
    const parsedAvatarUpdatedAt = Number(rawAvatarUpdatedAt);
    if (Number.isFinite(parsedAvatarUpdatedAt) && parsedAvatarUpdatedAt > 0) base.profile.avatarUpdatedAt = Math.floor(parsedAvatarUpdatedAt);
  }
  base.profile.name = base.profile.name.trim() || fallbackName;
  base.profile.level = rawProfile.level !== null && rawProfile.level !== undefined && rawProfile.level !== '' && Number.isFinite(Number(rawProfile.level)) ? Number(rawProfile.level) : null;
  // 旧角色没有 talentGrowth：以当前职业/等级为起点，不追溯补发。currentHp/currentSp 默认 null（未消耗，跟随上限）。
  base.talentGrowth = normalizeTalentGrowth(raw.talentGrowth, base.profile);
  base.currentHp = normalizeCurrentVital(raw.currentHp);
  base.currentSp = normalizeCurrentVital(raw.currentSp);
  base.currentIntelligence = normalizeCurrentVital(raw.currentIntelligence);
  base.currentQi = normalizeCurrentVital(raw.currentQi);

  base.journal = Array.isArray(raw.journal) ? raw.journal.filter(v => v && typeof v === 'object').map(v => ({ id: idOr(v.id, 'journal'), event: text(v.event), gain: text(v.gain) })) : [];

  base.attributes = {};
  for (const def of ATTR_DEFS) {
    const src = raw.attributes && typeof raw.attributes === 'object' && !Array.isArray(raw.attributes) ? raw.attributes[def.key] : null;
    const talentItems = src && Array.isArray(src.talentItems) ? src.talentItems.filter(v => v && typeof v === 'object').map(v => {
      const item = {
        id: idOr(v.id, 'talent'), name: text(v.name), value: num(v.value), fixed: Boolean(v.fixed),
        ...(v.auto === true ? { auto: true } : {}),
      };
      const formula = v.auto === true ? null : formulaTools.normalizeFormula(v.formula);
      if (formula) item.formula = formula;
      return item;
    }) : [];
    base.attributes[def.key] = {
      talentItems: talentItems.length ? talentItems : defaults.attributes[def.key].talentItems,
      extraItems: src && Array.isArray(src.extraItems) ? src.extraItems.filter(v => v && typeof v === 'object').map(v => {
        const item = { id: idOr(v.id, 'attr'), name: text(v.name), value: num(v.value) };
        if (v.auto === true) {
          item.auto = true;
        } else {
          const formula = formulaTools.normalizeFormula(v.formula);
          if (formula) item.formula = formula;
        }
        return item;
      }) : [],
    };
  }

  base.extraHp = normalizePairedItems(raw.extraHp, 'extra');
  base.extraSp = normalizePairedItems(raw.extraSp, 'extra');
  base.extraQi = normalizePairedItems(raw.extraQi, 'extra');
  base.special = {};
  for (const key of SPECIAL_KEYS) base.special[key] = normalizePairedItems(raw.special && typeof raw.special === 'object' ? raw.special[key] : [], 'stat');

  base.customAttrs = [];
  for (let i = 0; i < 7; i += 1) {
    const src = Array.isArray(raw.customAttrs) ? raw.customAttrs[i] : null;
    base.customAttrs.push({
      name: src && typeof src.name === 'string' && src.name.trim() ? src.name : '自定义属性' + (i + 1),
      items: src ? normalizePairedItems(src.items, 'stat') : [],
    });
  }

  base.knowledge = Array.isArray(raw.knowledge) ? raw.knowledge.filter(v => v && typeof v === 'object').map(v => ({ id: idOr(v.id, 'knowledge'), name: text(v.name), level: text(v.level), proficiency: num(v.proficiency) })) : [];

  const seenSkillIds = new Set();
  base.skills = [];
  if (Array.isArray(raw.skills)) {
    for (const entry of raw.skills) {
      const skill = normalizeSkill(entry);
      if (!skill) continue;
      if (seenSkillIds.has(skill.id)) skill.id = newId('skill');
      seenSkillIds.add(skill.id);
      base.skills.push(skill);
    }
  }

  // 旧卡无损迁移：历史 magicBaseSpells / magicCore.addedSpells / magicMarkers[].addedSpells
  // 统一转换为标准 mofa 技能并挂上 grantedBy，随后旧数组恒为空。
  function migrateLegacyGrant(rawGrant, grantedBy) {
    if (!rawGrant || typeof rawGrant !== 'object' || Array.isArray(rawGrant)) return;
    const normalized = normalizeGrantedSpell(rawGrant);
    if (!normalized) return;
    const existing = base.skills.find(skill => skill.id === normalized.id);
    if (existing) {
      if (!existing.grantedBy) existing.grantedBy = grantedBy;
      return;
    }
    const skill = {
      id: normalized.id,
      name: normalized.name,
      professionCode: 'mofa',
      fields: normalized.fields,
      notes: normalized.notes,
      favorite: normalized.favorite,
      equipped: normalized.equipped,
    };
    if (normalized.officialSkillId) skill.officialSkillId = normalized.officialSkillId;
    skill.grantedBy = grantedBy;
    // 额外法术与普通技能共用完整效果状态：bonusEnabled / effectOverrides / manualEffects / 联动字段。
    Object.assign(skill, skillTools.normalizeEffectState(rawGrant));
    base.skills.push(skill);
  }
  for (const grant of Array.isArray(rawSettings.magicBaseSpells) ? rawSettings.magicBaseSpells : []) {
    migrateLegacyGrant(grant, { kind: 'base' });
  }
  if (base.skillSettings.magicCore && rawSettings.magicCore && typeof rawSettings.magicCore === 'object' && !Array.isArray(rawSettings.magicCore)) {
    const coreId = base.skillSettings.magicCore.id;
    for (const grant of Array.isArray(rawSettings.magicCore.addedSpells) ? rawSettings.magicCore.addedSpells : []) {
      migrateLegacyGrant(grant, { kind: 'core', markerId: coreId });
    }
  }
  const rawMarkers = Array.isArray(rawSettings.magicMarkers)
    ? rawSettings.magicMarkers.filter(v => v && typeof v === 'object' && !Array.isArray(v))
    : [];
  const markerCount = Math.min(rawMarkers.length, base.skillSettings.magicMarkers.length);
  for (let i = 0; i < markerCount; i += 1) {
    const marker = base.skillSettings.magicMarkers[i];
    for (const grant of Array.isArray(rawMarkers[i].addedSpells) ? rawMarkers[i].addedSpells : []) {
      migrateLegacyGrant(grant, { kind: 'marker', markerId: marker.id });
    }
  }
  // 保持旧读者结构：外层数组键保留，但所有法术统一沉淀在 character.skills[]。
  base.skillSettings.magicBaseSpells = [];
  if (base.skillSettings.magicCore) base.skillSettings.magicCore.addedSpells = [];
  for (const marker of base.skillSettings.magicMarkers) marker.addedSpells = [];

  // 绑定校验与孤儿自动解绑：归属不存在时只解除绑定并取消装配，技能与笔记始终保留。
  const coreOwner = base.skillSettings.magicCore;
  const markerIds = new Set(base.skillSettings.magicMarkers.map(marker => marker.id));
  for (const skill of base.skills) {
    if (!skill.grantedBy) continue;
    const binding = normalizeGrantedBy(skill.grantedBy);
    if (!binding) {
      delete skill.grantedBy;
      skill.equipped = false;
      continue;
    }
    if (binding.kind === 'base') {
      skill.grantedBy = { kind: 'base' };
      continue;
    }
    if (binding.kind === 'core') {
      if (coreOwner) skill.grantedBy = { kind: 'core', markerId: coreOwner.id };
      else { delete skill.grantedBy; skill.equipped = false; }
      continue;
    }
    if (markerIds.has(binding.markerId)) skill.grantedBy = { kind: 'marker', markerId: binding.markerId };
    else { delete skill.grantedBy; skill.equipped = false; }
  }

  base.classCore = { description: text(raw.classCore && typeof raw.classCore === 'object' ? raw.classCore.description : '') };
  base.customTraits = normalizeRecordTraits(raw.customTraits);
  base.featureNotes = {};
  if (raw.featureNotes && typeof raw.featureNotes === 'object' && !Array.isArray(raw.featureNotes)) {
    for (const [key, value] of Object.entries(raw.featureNotes)) if (typeof value === 'string' && key.length <= 120) base.featureNotes[key] = value;
  }
  // 每条联动口诀的自定义摘要同样是稀疏扩展字段：没有有效条目时不挂键。
  const linkageSummaries = normalizeLinkageSummaries(raw.linkageSummaries);
  if (Object.keys(linkageSummaries).length) base.linkageSummaries = linkageSummaries;

  const seenFormatIds = new Set();
  base.itemFormats = [];
  if (Array.isArray(raw.itemFormats)) {
    for (const entry of raw.itemFormats) {
      const format = itemTools.normalizeCustomItemFormat(entry, newId);
      if (!format || seenFormatIds.has(format.id)) continue;
      seenFormatIds.add(format.id);
      base.itemFormats.push(format);
      if (base.itemFormats.length >= 40) break;
    }
  }
  base.starterGear = itemTools.normalizeStarterGear(raw.starterGear);
  base.classGear = itemTools.normalizeClassGear(raw.classGear, newId);

  base.inventory = { backpack: [], warehouse: [] };
  for (const kind of ['backpack', 'warehouse']) {
    const list = raw.inventory && typeof raw.inventory === 'object' ? raw.inventory[kind] : null;
    base.inventory[kind] = Array.isArray(list) ? list.filter(v => v && typeof v === 'object').map(v => itemTools.normalizeInventoryItem(v, newId)) : [];
  }

  base.resources = RESOURCE_DEFS.map(def => {
    const src = Array.isArray(raw.resources) ? raw.resources.find(r => r && r.id === def.id) : null;
    return {
      id: def.id,
      name: def.custom && src && typeof src.name === 'string' && src.name.trim() ? src.name : def.name,
      entries: src && Array.isArray(src.entries) ? src.entries.filter(v => v && typeof v === 'object').map(v => ({ id: idOr(v.id, 'entry'), label: text(v.label), amount: num(v.amount) })) : [],
    };
  });

  base.relations = { allies: [], grudges: [] };
  for (const kind of ['allies', 'grudges']) {
    const list = raw.relations && typeof raw.relations === 'object' ? raw.relations[kind] : null;
    base.relations[kind] = Array.isArray(list) ? list.filter(v => v && typeof v === 'object').map(v => ({ id: idOr(v.id, 'relation'), name: text(v.name), relation: text(v.relation), summary: text(v.summary) })) : [];
  }
  reconcileTalentGrowth(base);
  formulaTools.syncFormulaValues(base, computeDerived(base));
  return base;
}

export function summarizeCharacter(character, revision, updatedAt = character.updatedAt) {
  const summary = {
    id: character.id,
    name: character.profile.name || '未命名角色',
    revision,
    createdAt: character.createdAt,
    updatedAt,
    cls: character.profile.cls || '',
    subclass: character.profile.subclass || '',
    level: character.profile.level,
    origin: character.profile.origin || '',
    skillCount: character.skills.length,
  };
  if (character.profile && character.profile.avatarImageId) {
    summary.avatarImageId = character.profile.avatarImageId;
    summary.avatarUpdatedAt = character.profile.avatarUpdatedAt || updatedAt;
  }
  return summary;
}

/** Convert a catalog entry into an editable, independent character skill. */
export function skillFromOfficial(entry, { favorite = false, notes = '', extraTags = [] } = {}) {
  const profession = getSkillProfession(entry.professionCode);
  if (profession) {
    const fields = normalizeSkillFields(profession.code, entry.fields);
    const tagField = profession.fields.find(field => field.role === 'tags');
    if (tagField && Array.isArray(extraTags) && extraTags.length) {
      const existing = String(fields[tagField.key] || '').split(/[,，、;；]+/).map(value => value.trim()).filter(Boolean);
      const merged = [...new Set([...existing, ...extraTags.map(value => String(value).trim()).filter(Boolean)])];
      fields[tagField.key] = merged.join('、');
    }
    return {
      id: newId('skill'),
      name: entry.name,
      professionCode: profession.code,
      fields,
      notes: String(notes || '').trim(),
      favorite: Boolean(favorite),
      equipped: true,
      ...(profession.code === 'yineng' ? { skillCategory: 'general' } : {}),
      officialSkillId: entry.id,
    };
  }
  const tagNames = [entry.profession, ...(entry.tags || []), ...(Array.isArray(extraTags) ? extraTags : [])]
    .map(x => String(x).trim()).filter(Boolean);
  const uniqueTags = [...new Set(tagNames)];
  const noteParts = [String(notes || '').trim(), entry.notes || ''].filter(Boolean);
  const skill = {
    id: newId('skill'),
    name: entry.name,
    effect: entry.rawText || entry.effect || '',
    notes: [...new Set(noteParts)].join('\n\n'),
    tags: uniqueTags.join('、'),
    favorite: Boolean(favorite),
    officialSkillId: entry.id,
  };
  return skill;
}

/** Convert an official catalog entry into an editable structured inventory copy with a human-readable snapshot. */
export function inventoryItemFromOfficial(entry, pricePolicy = null, options = {}) {
  return itemTools.structuredFromOfficialEntry(entry, pricePolicy, newId);
}
