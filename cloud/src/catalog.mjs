// Official skills / items catalog stored in D1.
// Snapshots are shaped exactly like server/data/official-*.snapshot.json and the
// contentSha256 follows the snapshot generators' canonical-JSON algorithms
// (skills: {professions, skills}; items: {items, pricePolicy, sheets}).

import { sha256Hex } from './crypto.mjs';

export class CatalogError extends Error {
  constructor(message, status = 400, code = 'invalid_catalog') {
    super(message);
    this.name = 'CatalogError';
    this.status = status;
    this.code = code;
  }
}

export const SNAPSHOT_KINDS = {
  skills: 'shixi-official-skills',
  items: 'shixi-official-items',
};

export function normalizeKind(kind) {
  const value = String(kind ?? '').trim().toLowerCase();
  if (value === 'skills' || value === 'skill' || value === SNAPSHOT_KINDS.skills) return 'skills';
  if (value === 'items' || value === 'item' || value === SNAPSHOT_KINDS.items) return 'items';
  throw new CatalogError(`未知的官方库类型：${kind}`);
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function cloneJson(value) {
  if (value === undefined) return undefined;
  return JSON.parse(JSON.stringify(value));
}

function parseJson(value, fallback) {
  if (typeof value !== 'string' || !value) return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function nowIso() {
  return new Date().toISOString();
}

function cleanText(value) {
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  return String(value);
}

/** Key-sorted JSON serialization used by the official catalog hash. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function normalizePrice(raw, allowMissingPrice = false) {
  if (raw === null || raw === undefined) {
    if (!allowMissingPrice) throw new CatalogError('官方物品缺少 price 对象');
    return { raw: '未标价', kind: 'non_monetary', status: 'non_monetary', amount: null, currency: null, per: null };
  }
  if (!isPlainObject(raw)) throw new CatalogError('官方物品的 price 必须是对象');
  const statuses = new Set(['current', 'legacy_era', 'non_monetary']);
  if (!statuses.has(raw.status)) throw new CatalogError('官方物品价格状态 status 无效');
  if (raw.kind !== 'currency' && raw.kind !== 'non_monetary') throw new CatalogError('官方物品价格类型 kind 无效');
  if (typeof raw.raw !== 'string' || !raw.raw.trim()) throw new CatalogError('官方物品缺少原始价格文本 price.raw');
  if (raw.kind === 'currency' && (typeof raw.amount !== 'string' || !/^[0-9]+(?:\.[0-9]+)?$/.test(raw.amount))) {
    throw new CatalogError('货币价格的 price.amount 必须是非负十进制字符串');
  }
  const price = {
    raw: raw.raw.trim(),
    kind: raw.kind,
    status: raw.status,
    amount: raw.kind === 'currency' ? raw.amount : null,
    currency: raw.kind === 'currency' ? String(raw.currency || '时空币') : null,
    per: typeof raw.per === 'string' && raw.per ? raw.per : null,
  };
  if (raw.comment && typeof raw.comment === 'object') {
    price.comment = {
      text: String(raw.comment.text || ''),
      author: String(raw.comment.author || ''),
      createdAt: String(raw.comment.createdAt || ''),
    };
  }
  if (raw.source && typeof raw.source === 'object') {
    price.source = {
      sheetName: String(raw.source.sheetName || ''),
      cell: String(raw.source.cell || ''),
      column: String(raw.source.column || ''),
      cellValue: String(raw.source.cellValue || ''),
    };
  }
  return price;
}

/** Normalizes one skill entry to the exact field shape used by official-skills.snapshot.json. */
export function normalizeSkillRecord(raw, { ordinal = 1, requireProfession = true } = {}) {
  if (!isPlainObject(raw)) throw new CatalogError('官方技能条目必须是对象');
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 160) throw new CatalogError('官方技能缺少合法 id');
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new CatalogError(`官方技能缺少名称：${raw.id}`);
  const profession = typeof raw.profession === 'string' ? raw.profession.trim() : '';
  if (!profession && requireProfession) throw new CatalogError(`官方技能缺少所属职业：${raw.id}`);
  const professionCode = typeof raw.professionCode === 'string' && raw.professionCode ? raw.professionCode : String(ordinal);
  const tags = Array.isArray(raw.tags) ? raw.tags.map(String).filter(Boolean) : [];
  return {
    id: raw.id,
    name: raw.name.trim(),
    nameRaw: typeof raw.nameRaw === 'string' ? raw.nameRaw : raw.name,
    profession: profession || '未分类',
    professionCode,
    tags,
    effect: typeof raw.effect === 'string' ? raw.effect : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    rawText: typeof raw.rawText === 'string' ? raw.rawText : '',
    fields: isPlainObject(raw.fields) ? cloneJson(raw.fields) : {},
    source: isPlainObject(raw.source) ? cloneJson(raw.source) : {},
  };
}

/** Normalizes one item entry to the exact field shape used by official-items.snapshot.json. */
export function normalizeItemRecord(raw, { allowMissingPrice = false } = {}) {
  if (!isPlainObject(raw)) throw new CatalogError('官方物品条目必须是对象');
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 160) throw new CatalogError('官方物品缺少合法 id');
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new CatalogError(`官方物品缺少名称：${raw.id}`);
  return {
    id: raw.id,
    name: raw.name.trim(),
    nameRaw: cleanText(raw.nameRaw) || raw.name,
    sheetName: cleanText(raw.sheetName),
    sheetCode: cleanText(raw.sheetCode),
    kind: cleanText(raw.kind),
    kindLabel: cleanText(raw.kindLabel),
    quality: cleanText(raw.quality),
    type: cleanText(raw.type),
    summary: cleanText(raw.summary),
    effect: cleanText(raw.effect),
    notes: cleanText(raw.notes),
    rawText: cleanText(raw.rawText),
    price: normalizePrice(raw.price, allowMissingPrice),
    fields: isPlainObject(raw.fields) ? cloneJson(raw.fields) : {},
    source: isPlainObject(raw.source) ? cloneJson(raw.source) : {},
  };
}

function rowToSkill(row) {
  return {
    id: row.id,
    name: row.name,
    nameRaw: row.name_raw ?? row.name,
    profession: row.profession,
    professionCode: row.profession_code,
    tags: parseJson(row.tags_json, []),
    effect: row.effect ?? '',
    notes: row.notes ?? '',
    rawText: row.raw_text ?? '',
    fields: parseJson(row.fields_json, {}),
    source: parseJson(row.source_json, {}),
  };
}

function rowToItem(row) {
  return {
    id: row.id,
    name: row.name,
    nameRaw: row.name_raw ?? row.name,
    sheetName: row.sheet_name ?? '',
    sheetCode: row.sheet_code ?? '',
    kind: row.kind ?? '',
    kindLabel: row.kind_label ?? '',
    quality: row.quality ?? '',
    type: row.type ?? '',
    summary: row.summary ?? '',
    effect: row.effect ?? '',
    notes: row.notes ?? '',
    rawText: row.raw_text ?? '',
    price: parseJson(row.price_json, null),
    fields: parseJson(row.fields_json, {}),
    source: parseJson(row.source_json, {}),
  };
}

export async function listOfficialSkills(db) {
  const result = await db.prepare('SELECT * FROM official_skills ORDER BY sort_order ASC, id ASC').all();
  return (result.results || []).map(rowToSkill);
}

export async function getOfficialSkill(db, id) {
  const row = await db.prepare('SELECT * FROM official_skills WHERE id = ?').bind(id).first();
  return row ? rowToSkill(row) : null;
}

export async function listOfficialItems(db) {
  const result = await db.prepare('SELECT * FROM official_items ORDER BY sort_order ASC, id ASC').all();
  return (result.results || []).map(rowToItem);
}

export async function getOfficialItem(db, id) {
  const row = await db.prepare('SELECT * FROM official_items WHERE id = ?').bind(id).first();
  return row ? rowToItem(row) : null;
}

function emptyMeta() {
  return {
    schemaVersion: 1,
    source: {},
    generatedAt: null,
    professions: [],
    sheets: [],
    pricePolicy: {},
    extra: {},
  };
}

const META_KEYS = new Set(['schemaVersion', 'kind', 'source', 'generatedAt', 'professions', 'sheets', 'pricePolicy']);

function hydrateMeta(parsed) {
  if (!isPlainObject(parsed)) return emptyMeta();
  const extra = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!META_KEYS.has(key)) extra[key] = cloneJson(value);
  }
  return {
    schemaVersion: Number.isInteger(parsed.schemaVersion) ? parsed.schemaVersion : 1,
    source: isPlainObject(parsed.source) ? cloneJson(parsed.source) : {},
    generatedAt: typeof parsed.generatedAt === 'string' ? parsed.generatedAt : null,
    professions: Array.isArray(parsed.professions) ? cloneJson(parsed.professions) : [],
    sheets: Array.isArray(parsed.sheets) ? cloneJson(parsed.sheets) : [],
    pricePolicy: isPlainObject(parsed.pricePolicy) ? cloneJson(parsed.pricePolicy) : {},
    extra,
  };
}

function serializeMeta(kind, meta) {
  const base = {
    schemaVersion: 1,
    kind: SNAPSHOT_KINDS[kind],
    source: meta.source || {},
    generatedAt: meta.generatedAt || null,
  };
  if (kind === 'skills') {
    return JSON.stringify({ ...base, professions: meta.professions || [], ...(meta.extra || {}) });
  }
  return JSON.stringify({
    ...base,
    sheets: meta.sheets || [],
    pricePolicy: meta.pricePolicy || {},
    ...(meta.extra || {}),
  });
}

async function loadMeta(db, kind) {
  const row = await db.prepare('SELECT * FROM catalog_meta WHERE kind = ?').bind(kind).first();
  if (!row) return { row: null, meta: hydrateMeta({}) };
  return { row, meta: hydrateMeta(parseJson(row.meta_json, {})) };
}

function withProfessionCounts(professions, rows) {
  const defs = (Array.isArray(professions) ? professions : []).filter(isPlainObject).map(item => cloneJson(item));
  const known = new Set(defs.map(def => String(def.code ?? '')));
  let maxOrder = defs.reduce((max, def) => Math.max(max, Number(def.order) || 0), 0);
  for (const row of rows) {
    const code = String(row.professionCode || 'unknown');
    if (!known.has(code)) {
      known.add(code);
      maxOrder += 1;
      defs.push({
        order: maxOrder,
        name: row.profession || code,
        code,
        count: 0,
        skillType: '',
        fields: [],
      });
    }
  }
  for (const def of defs) {
    const code = String(def.code ?? '');
    def.count = rows.filter(row => String(row.professionCode ?? '') === code).length;
  }
  return defs;
}

function sheetCoversRow(def, row) {
  if (def.name) return row.sheetName === def.name;
  return Boolean(def.code) && row.sheetName === '' && row.sheetCode === def.code;
}

function withSheetCounts(sheets, rows) {
  const defs = (Array.isArray(sheets) ? sheets : []).filter(isPlainObject).map(item => cloneJson(item));
  let maxOrder = defs.reduce((max, def) => Math.max(max, Number(def.order) || 0), 0);
  for (const row of rows) {
    if (defs.some(def => sheetCoversRow(def, row))) continue;
    maxOrder += 1;
    defs.push({
      order: maxOrder,
      name: row.sheetName || row.sheetCode || '未分类',
      code: row.sheetCode || '',
      count: 0,
    });
  }
  for (const def of defs) {
    def.count = rows.filter(row => sheetCoversRow(def, row)).length;
  }
  return defs;
}

function extractExtras(raw, known) {
  const extra = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!known.has(key)) extra[key] = cloneJson(value);
  }
  return extra;
}

async function buildSkillSnapshot(meta, rows) {
  const professions = withProfessionCounts(meta.professions, rows);
  const contentSha256 = await sha256Hex(canonicalJson({ professions, skills: rows }));
  return {
    schemaVersion: 1,
    kind: SNAPSHOT_KINDS.skills,
    source: cloneJson(meta.source || {}),
    generatedAt: meta.generatedAt || null,
    contentSha256,
    skillCount: rows.length,
    professions,
    skills: rows,
    ...(meta.extra || {}),
  };
}

async function buildItemSnapshot(meta, rows) {
  const sheets = withSheetCounts(meta.sheets, rows);
  const pricePolicy = isPlainObject(meta.pricePolicy) ? cloneJson(meta.pricePolicy) : {};
  const contentSha256 = await sha256Hex(canonicalJson({ items: rows, pricePolicy, sheets }));
  return {
    schemaVersion: 1,
    kind: SNAPSHOT_KINDS.items,
    source: cloneJson(meta.source || {}),
    generatedAt: meta.generatedAt || null,
    contentSha256,
    itemCount: rows.length,
    sheets,
    pricePolicy,
    items: rows,
    ...(meta.extra || {}),
  };
}

/** Recomputes counts, canonical contentSha256 and catalog_meta.version_hash from D1 rows. */
export async function recomputeCatalogMeta(db, kind, options = {}) {
  const k = normalizeKind(kind);
  const { meta } = await loadMeta(db, k);
  const now = nowIso();
  meta.generatedAt = typeof options.generatedAt === 'string' && options.generatedAt ? options.generatedAt : (meta.generatedAt || now);
  const rows = k === 'skills' ? await listOfficialSkills(db) : await listOfficialItems(db);
  const snapshot = k === 'skills' ? await buildSkillSnapshot(meta, rows) : await buildItemSnapshot(meta, rows);
  if (k === 'skills') {
    meta.professions = snapshot.professions;
  } else {
    meta.sheets = snapshot.sheets;
    meta.pricePolicy = snapshot.pricePolicy;
  }
  await db.prepare(
    `INSERT INTO catalog_meta (kind, version_hash, item_count, meta_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(kind) DO UPDATE SET
       version_hash = excluded.version_hash,
       item_count = excluded.item_count,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`,
  ).bind(k, snapshot.contentSha256, rows.length, serializeMeta(k, meta), now).run();
  return {
    kind: k,
    snapshotKind: SNAPSHOT_KINDS[k],
    versionHash: snapshot.contentSha256,
    version_hash: snapshot.contentSha256,
    contentSha256: snapshot.contentSha256,
    count: rows.length,
    itemCount: rows.length,
    ...(k === 'skills' ? { skillCount: rows.length } : {}),
    generatedAt: meta.generatedAt,
    updatedAt: now,
    source: meta.source,
    ...(k === 'skills' ? { professions: meta.professions } : { sheets: meta.sheets, pricePolicy: meta.pricePolicy }),
  };
}

/** Imports a full official snapshot (skills or items), replacing the table atomically via D1 batch. */
export async function importCatalogSnapshot(db, kind, raw) {
  const k = normalizeKind(kind);
  if (!isPlainObject(raw)) throw new CatalogError('快照必须是 JSON 对象');
  if (raw.kind !== SNAPSHOT_KINDS[k] || raw.schemaVersion !== 1) {
    throw new CatalogError(`不是可识别的时隙卡册官方${k === 'skills' ? '技能' : '物品'}快照（kind/schemaVersion 不匹配）`);
  }
  const listKey = k === 'skills' ? 'skills' : 'items';
  if (!Array.isArray(raw[listKey])) throw new CatalogError(`快照缺少 ${listKey} 数组`);
  const rows = raw[listKey].map((entry, index) => (
    k === 'skills'
      ? normalizeSkillRecord(entry, { ordinal: index + 1, requireProfession: true })
      : normalizeItemRecord(entry, { allowMissingPrice: false })
  ));
  const ids = new Set();
  for (const row of rows) {
    if (ids.has(row.id)) throw new CatalogError(`快照中存在重复的 id：${row.id}`);
    ids.add(row.id);
  }
  const now = nowIso();
  const generatedAt = typeof raw.generatedAt === 'string' && raw.generatedAt ? raw.generatedAt : now;
  const known = k === 'skills'
    ? new Set(['schemaVersion', 'kind', 'source', 'generatedAt', 'contentSha256', 'skillCount', 'professions', 'skills'])
    : new Set(['schemaVersion', 'kind', 'source', 'generatedAt', 'contentSha256', 'itemCount', 'sheets', 'pricePolicy', 'items']);
  const meta = {
    schemaVersion: 1,
    source: isPlainObject(raw.source) ? cloneJson(raw.source) : {},
    generatedAt,
    professions: k === 'skills' && Array.isArray(raw.professions) ? cloneJson(raw.professions.filter(isPlainObject)) : [],
    sheets: k === 'items' && Array.isArray(raw.sheets) ? cloneJson(raw.sheets.filter(isPlainObject)) : [],
    pricePolicy: k === 'items' && isPlainObject(raw.pricePolicy) ? cloneJson(raw.pricePolicy) : {},
    extra: extractExtras(raw, known),
  };

  const statements = [db.prepare(k === 'skills' ? 'DELETE FROM official_skills' : 'DELETE FROM official_items')];
  if (k === 'skills') {
    const insert = db.prepare(
      `INSERT INTO official_skills
       (id, name, name_raw, profession, profession_code, tags_json, effect, notes, raw_text, fields_json, source_json, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    rows.forEach((row, index) => {
      statements.push(insert.bind(
        row.id, row.name, row.nameRaw, row.profession, row.professionCode,
        JSON.stringify(row.tags), row.effect, row.notes, row.rawText,
        JSON.stringify(row.fields), JSON.stringify(row.source), index + 1, now,
      ));
    });
  } else {
    const insert = db.prepare(
      `INSERT INTO official_items
       (id, name, name_raw, sheet_name, sheet_code, kind, kind_label, quality, type, summary, effect, notes, raw_text, price_json, fields_json, source_json, sort_order, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    rows.forEach((row, index) => {
      statements.push(insert.bind(
        row.id, row.name, row.nameRaw, row.sheetName, row.sheetCode, row.kind, row.kindLabel,
        row.quality, row.type, row.summary, row.effect, row.notes, row.rawText,
        JSON.stringify(row.price), JSON.stringify(row.fields), JSON.stringify(row.source), index + 1, now,
      ));
    });
  }
  statements.push(db.prepare(
    `INSERT INTO catalog_meta (kind, version_hash, item_count, meta_json, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(kind) DO UPDATE SET
       version_hash = excluded.version_hash,
       item_count = excluded.item_count,
       meta_json = excluded.meta_json,
       updated_at = excluded.updated_at`,
  ).bind(k, '', rows.length, serializeMeta(k, meta), now));
  await db.batch(statements);
  return recomputeCatalogMeta(db, k, { generatedAt });
}

export async function getCatalogSnapshot(db, kind) {
  const k = normalizeKind(kind);
  const { meta } = await loadMeta(db, k);
  const rows = k === 'skills' ? await listOfficialSkills(db) : await listOfficialItems(db);
  return k === 'skills' ? buildSkillSnapshot(meta, rows) : buildItemSnapshot(meta, rows);
}

/** Summary of both catalog versions, counts and definitions without returning row arrays. */
export async function getCatalogMeta(db, kind) {
  const k = normalizeKind(kind);
  const { row, meta } = await loadMeta(db, k);
  const rows = k === 'skills' ? await listOfficialSkills(db) : await listOfficialItems(db);
  const generatedAt = meta.generatedAt || null;
  const updatedAt = row ? row.updated_at : null;
  if (k === 'skills') {
    const professions = withProfessionCounts(meta.professions, rows);
    const versionHash = await sha256Hex(canonicalJson({ professions, skills: rows }));
    return {
      kind: 'skills',
      snapshotKind: SNAPSHOT_KINDS.skills,
      versionHash,
      version_hash: versionHash,
      contentSha256: versionHash,
      count: rows.length,
      itemCount: rows.length,
      skillCount: rows.length,
      generatedAt,
      updatedAt,
      source: meta.source,
      professions,
    };
  }
  const sheets = withSheetCounts(meta.sheets, rows);
  const pricePolicy = isPlainObject(meta.pricePolicy) ? meta.pricePolicy : {};
  const versionHash = await sha256Hex(canonicalJson({ items: rows, pricePolicy, sheets }));
  return {
    kind: 'items',
    snapshotKind: SNAPSHOT_KINDS.items,
    versionHash,
    version_hash: versionHash,
    contentSha256: versionHash,
    count: rows.length,
    itemCount: rows.length,
    generatedAt,
    updatedAt,
    source: meta.source,
    sheets,
    pricePolicy,
  };
}
