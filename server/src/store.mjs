// SQLite persistence for character sheets, the official skill catalog and the official item catalog.
// Uses Node's built-in node:sqlite (Node.js >= 22.5, developed on 24.x) — no npm packages.
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  normalizeCharacter, normalizeSkill, skillHasAnyContent, summarizeCharacter, skillFromOfficial, inventoryItemFromOfficial, APP_ID, SCHEMA_VERSION, isSafeId, newId, normalizeAvatarCrop,
} from './character-model.mjs';
import { getSkillProfession, skillTypeFor } from './skill-schema.mjs';
import { HttpError, notFound, conflict, badRequest } from './errors.mjs';
import { computeDerived } from './rules.mjs';
import { autoEquipForNewSkill, equipCapacity, exclusiveCount, skillCategoryOf } from './skill-mechanics.mjs';

function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value && typeof value === 'object') {
    return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export const IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const IMAGE_MIME_WHITELIST = new Set(IMAGE_MIME_TYPES);
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
export const MAX_CHARACTER_IMAGES = 30;

/** 解析并校验图片 Data URL：白名单 MIME、合法 base64、解码后不超过 4MB。 */
export function parseImageDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string') throw badRequest('图片必须是 data:image/...;base64,... 格式的 Data URL');
  const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(dataUrl.trim());
  if (!match) throw badRequest('图片必须是 data:image/...;base64,... 格式的 Data URL');
  const mime = match[1].trim().toLowerCase();
  if (!IMAGE_MIME_WHITELIST.has(mime)) throw badRequest('不支持的图片类型：' + mime + '（仅支持 PNG / JPEG / WebP / GIF）');
  let payload = match[2].replace(/\s+/g, '');
  if (!payload || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) throw badRequest('图片数据不是合法的 base64 编码');
  if (payload.length % 4 === 1) throw badRequest('图片数据不是合法的 base64 编码');
  while (payload.length % 4 !== 0) payload += '=';
  if (payload.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4 + 4) throw badRequest('图片超过 4MB 上限');
  const buffer = Buffer.from(payload, 'base64');
  if (!buffer.length) throw badRequest('图片数据为空');
  if (buffer.length > MAX_IMAGE_BYTES) throw badRequest('图片超过 4MB 上限');
  return { mime, base64: buffer.toString('base64'), sizeBytes: buffer.length };
}

function toImageDimension(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.floor(n);
}

function toImageLabel(value) {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, 200);
}

function imageRowToMeta(row) {
  return {
    id: row.id,
    label: row.label || '',
    mime: row.mime,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    sizeBytes: Number(row.size_bytes) || 0,
    createdAt: Number(row.created_at) || 0,
  };
}

function normalizeCatalogEntry(raw, ordinal) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('官方技能条目必须是对象');
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 160) throw badRequest('官方技能缺少合法 id');
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw badRequest('官方技能缺少名称');
  if (typeof raw.profession !== 'string' || !raw.profession.trim()) throw badRequest('官方技能缺少所属职业');
  const tags = Array.isArray(raw.tags) ? raw.tags.map(String).filter(Boolean) : [];
  const fields = raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields) ? raw.fields : {};
  const source = raw.source && typeof raw.source === 'object' && !Array.isArray(raw.source) ? raw.source : {};
  return {
    ordinal,
    id: raw.id,
    name: raw.name.trim(),
    nameRaw: typeof raw.nameRaw === 'string' ? raw.nameRaw : raw.name,
    profession: raw.profession.trim(),
    professionCode: typeof raw.professionCode === 'string' && raw.professionCode ? raw.professionCode : String(ordinal),
    tags,
    effect: typeof raw.effect === 'string' ? raw.effect : '',
    notes: typeof raw.notes === 'string' ? raw.notes : '',
    rawText: typeof raw.rawText === 'string' ? raw.rawText : '',
    fields,
    source,
  };
}

function normalizeSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('技能快照必须是 JSON 对象');
  if (raw.kind !== 'shixi-official-skills' || raw.schemaVersion !== 1) throw badRequest('不是可识别的时隙卡册官方技能快照（kind/schemaVersion 不匹配）');
  if (!Array.isArray(raw.skills)) throw badRequest('技能快照缺少 skills 数组');
  const skills = raw.skills.map((entry, index) => normalizeCatalogEntry(entry, index + 1));
  const ids = new Set();
  for (const skill of skills) {
    if (ids.has(skill.id)) throw badRequest('技能快照中存在重复的技能 id: ' + skill.id);
    ids.add(skill.id);
  }
  const professions = Array.isArray(raw.professions) ? raw.professions.filter(p => p && typeof p === 'object').map((p, i) => {
    const definition = getSkillProfession(p.code);
    return {
      order: Number.isFinite(Number(p.order)) ? Number(p.order) : i + 1,
      name: String(p.name || ''),
      code: String(p.code || ''),
      count: Number.isFinite(Number(p.count)) ? Number(p.count) : skills.filter(s => s.professionCode === p.code).length,
      skillType: String(p.skillType || (definition ? definition.skillType : '')),
      fields: Array.isArray(p.fields) && p.fields.length ? p.fields.filter(field => field && typeof field === 'object').map(field => ({
        key: String(field.key || ''), label: String(field.label || field.key || ''), role: String(field.role || 'meta'),
        ...(field.placeholder ? { placeholder: String(field.placeholder) } : {}),
      })) : (definition ? definition.fields : []),
    };
  }) : [];
  return {
    schemaVersion: 1,
    kind: 'shixi-official-skills',
    source: raw.source && typeof raw.source === 'object' ? raw.source : {},
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : new Date().toISOString(),
    contentSha256: typeof raw.contentSha256 === 'string' && /^[a-f0-9]{64}$/i.test(raw.contentSha256) ? raw.contentSha256 : createHash('sha256').update(canonicalJson(skills.map(({ ordinal, ...skill }) => skill))).digest('hex'),
    skillCount: skills.length,
    professions,
    skills,
  };
}

const ITEM_PRICE_STATUSES = new Set(['current', 'legacy_era', 'non_monetary']);

function normalizeItemEntry(raw, ordinal) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('官方物品条目必须是对象');
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 160) throw badRequest('官方物品缺少合法 id');
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw badRequest('官方物品缺少名称');
  if (!raw.price || typeof raw.price !== 'object' || Array.isArray(raw.price)) throw badRequest('官方物品缺少 price 对象：' + raw.id);
  const p = raw.price;
  if (!ITEM_PRICE_STATUSES.has(p.status)) throw badRequest('官方物品价格状态无效：' + raw.id);
  if (p.kind !== 'currency' && p.kind !== 'non_monetary') throw badRequest('官方物品价格类型无效：' + raw.id);
  if (typeof p.raw !== 'string' || !p.raw.trim()) throw badRequest('官方物品缺少原始价格文本：' + raw.id);
  if (p.kind === 'currency' && (typeof p.amount !== 'string' || !/^[0-9]+(?:\.[0-9]+)?$/.test(p.amount))) throw badRequest('货币价格 amount 必须是非负十进制字符串：' + raw.id);
  const fields = raw.fields && typeof raw.fields === 'object' && !Array.isArray(raw.fields) ? raw.fields : {};
  const source = raw.source && typeof raw.source === 'object' && !Array.isArray(raw.source) ? raw.source : {};
  const price = {
    raw: p.raw.trim(),
    kind: p.kind,
    status: p.status,
    amount: p.kind === 'currency' ? p.amount : null,
    currency: p.kind === 'currency' ? String(p.currency || '时空币') : null,
    per: typeof p.per === 'string' && p.per ? p.per : null,
  };
  if (p.comment && typeof p.comment === 'object') {
    price.comment = {
      text: String(p.comment.text || ''),
      author: String(p.comment.author || ''),
      createdAt: String(p.comment.createdAt || ''),
    };
  }
  if (p.source && typeof p.source === 'object') {
    price.source = {
      sheetName: String(p.source.sheetName || ''),
      cell: String(p.source.cell || ''),
      column: String(p.source.column || ''),
      cellValue: String(p.source.cellValue || ''),
    };
  }
  const clean = value => typeof value === 'string' ? value : (value === null || value === undefined ? '' : String(value));
  return {
    ordinal,
    id: raw.id,
    name: raw.name.trim(),
    nameRaw: clean(raw.nameRaw) || raw.name,
    sheetName: clean(raw.sheetName),
    sheetCode: clean(raw.sheetCode),
    kind: clean(raw.kind),
    kindLabel: clean(raw.kindLabel),
    quality: clean(raw.quality),
    type: clean(raw.type),
    summary: clean(raw.summary),
    effect: clean(raw.effect),
    notes: clean(raw.notes),
    rawText: clean(raw.rawText),
    price,
    fields,
    source,
  };
}

function normalizeItemSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('物品快照必须是 JSON 对象');
  if (raw.kind !== 'shixi-official-items' || raw.schemaVersion !== 1) throw badRequest('不是可识别的时隙卡册官方物品快照（kind/schemaVersion 不匹配）');
  if (!Array.isArray(raw.items)) throw badRequest('物品快照缺少 items 数组');
  const items = raw.items.map((entry, index) => normalizeItemEntry(entry, index + 1));
  const ids = new Set();
  for (const item of items) {
    if (ids.has(item.id)) throw badRequest('物品快照中存在重复的物品 id: ' + item.id);
    ids.add(item.id);
  }
  const sheets = Array.isArray(raw.sheets) ? raw.sheets.filter(s => s && typeof s === 'object').map((s, index) => ({
    order: Number.isFinite(Number(s.order)) ? Number(s.order) : index + 1,
    name: String(s.name || ''),
    code: String(s.code || ''),
    count: Number.isFinite(Number(s.count)) ? Number(s.count) : items.filter(item => item.sheetName === s.name).length,
  })) : [];
  return {
    schemaVersion: 1,
    kind: 'shixi-official-items',
    source: raw.source && typeof raw.source === 'object' ? raw.source : {},
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : new Date().toISOString(),
    contentSha256: typeof raw.contentSha256 === 'string' && /^[a-f0-9]{64}$/i.test(raw.contentSha256) ? raw.contentSha256 : createHash('sha256').update(canonicalJson({ items: items.map(({ ordinal, ...item }) => item), pricePolicy: raw.pricePolicy || {}, sheets })).digest('hex'),
    itemCount: items.length,
    sheets,
    pricePolicy: raw.pricePolicy && typeof raw.pricePolicy === 'object' && !Array.isArray(raw.pricePolicy) ? raw.pricePolicy : {},
    items,
  };
}

function searchTextForItem(entry) {
  const statusWords = entry.price.status === 'legacy_era' ? '旧时代 旧价格 旧价 待商议 新价格有待商议' : (entry.price.status === 'non_monetary' ? '非卖品 非货币 无价格定位 不可交易' : '售价');
  return [entry.name, entry.nameRaw, entry.sheetName, entry.sheetCode, entry.kindLabel, entry.quality, entry.type, entry.summary, entry.effect, entry.notes, entry.rawText,
    entry.price.raw, entry.price.status, statusWords,
    ...Object.entries(entry.fields || {}).flatMap(([k, v]) => [k, String(v)])].join('\n').toLowerCase();
}

function searchTextFor(entry) {
  return [entry.name, entry.nameRaw, entry.profession, entry.professionCode, skillTypeFor(entry.professionCode), ...(entry.tags || []), entry.rawText, entry.effect, entry.notes,
    ...Object.entries(entry.fields || {}).flatMap(([k, v]) => [k, String(v)])].join('\n').toLowerCase();
}

export function openStore({ dbPath, snapshotPath = null, forceSeed = false, quiet = true } = {}) {
  if (!dbPath) throw new Error('dbPath is required');
  if (dbPath !== ':memory:') mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  if (dbPath !== ':memory:') {
    try { db.exec('PRAGMA journal_mode = WAL;'); } catch (error) { if (!quiet) console.warn('WAL unavailable:', error.message); }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS characters (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS character_images (
      id TEXT PRIMARY KEY,
      character_id TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'gallery',
      label TEXT NOT NULL DEFAULT '',
      mime TEXT NOT NULL,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      data_base64 TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      FOREIGN KEY (character_id) REFERENCES characters(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_character_images_char ON character_images(character_id, kind, created_at);
    CREATE TABLE IF NOT EXISTS official_skills (
      id TEXT PRIMARY KEY,
      ordinal INTEGER NOT NULL,
      name TEXT NOT NULL,
      name_raw TEXT NOT NULL,
      profession TEXT NOT NULL,
      profession_code TEXT NOT NULL,
      tags_json TEXT NOT NULL,
      effect TEXT NOT NULL,
      notes TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      source_json TEXT NOT NULL,
      search_text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_official_skills_ordinal ON official_skills(ordinal);
    CREATE INDEX IF NOT EXISTS idx_official_skills_profession ON official_skills(profession_code);
    CREATE TABLE IF NOT EXISTS official_items (
      id TEXT PRIMARY KEY,
      ordinal INTEGER NOT NULL,
      name TEXT NOT NULL,
      name_raw TEXT NOT NULL,
      sheet_name TEXT NOT NULL,
      sheet_code TEXT NOT NULL,
      kind TEXT NOT NULL,
      kind_label TEXT NOT NULL,
      quality TEXT NOT NULL,
      item_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      effect TEXT NOT NULL,
      notes TEXT NOT NULL,
      raw_text TEXT NOT NULL,
      price_json TEXT NOT NULL,
      fields_json TEXT NOT NULL,
      source_json TEXT NOT NULL,
      search_text TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_official_items_ordinal ON official_items(ordinal);
    CREATE INDEX IF NOT EXISTS idx_official_items_sheet ON official_items(sheet_code);
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);

  const statements = {
    getMeta: db.prepare('SELECT value FROM meta WHERE key = ?'),
    setMeta: db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
    countCharacters: db.prepare('SELECT COUNT(*) AS n FROM characters'),
    countOfficial: db.prepare('SELECT COUNT(*) AS n FROM official_skills'),
    listCharacterRows: db.prepare('SELECT id, data, revision, created_at, updated_at FROM characters ORDER BY created_at ASC'),
    getCharacterRow: db.prepare('SELECT id, data, revision, created_at, updated_at FROM characters WHERE id = ?'),
    insertCharacter: db.prepare('INSERT INTO characters(id, data, revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'),
    updateCharacter: db.prepare('UPDATE characters SET data = ?, revision = ?, updated_at = ? WHERE id = ? AND revision = ?'),
    deleteCharacter: db.prepare('DELETE FROM characters WHERE id = ?'),
    countCharacterImages: db.prepare("SELECT COUNT(*) AS n FROM character_images WHERE character_id = ? AND kind = 'gallery'"),
    listGalleryImages: db.prepare("SELECT * FROM character_images WHERE character_id = ? AND kind = 'gallery' ORDER BY created_at ASC, rowid ASC"),
    getGalleryImageRow: db.prepare("SELECT * FROM character_images WHERE character_id = ? AND id = ? AND kind = 'gallery'"),
    getCharacterImageRow: db.prepare('SELECT * FROM character_images WHERE character_id = ? AND id = ?'),
    getAvatarImageRow: db.prepare("SELECT * FROM character_images WHERE character_id = ? AND kind = 'avatar' ORDER BY created_at DESC, rowid DESC LIMIT 1"),
    insertCharacterImage: db.prepare(`INSERT INTO character_images
      (id, character_id, kind, label, mime, width, height, size_bytes, data_base64, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    upsertAvatarImage: db.prepare(`INSERT INTO character_images
      (id, character_id, kind, label, mime, width, height, size_bytes, data_base64, created_at)
      VALUES (?, ?, 'avatar', '', ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        character_id = excluded.character_id,
        kind = excluded.kind,
        label = excluded.label,
        mime = excluded.mime,
        width = excluded.width,
        height = excluded.height,
        size_bytes = excluded.size_bytes,
        data_base64 = excluded.data_base64,
        created_at = excluded.created_at`),
    deleteCharacterImageRow: db.prepare("DELETE FROM character_images WHERE character_id = ? AND id = ? AND kind = 'gallery'"),
    deleteAvatarImages: db.prepare("DELETE FROM character_images WHERE character_id = ? AND kind = 'avatar'"),
    deleteCharacterImages: db.prepare('DELETE FROM character_images WHERE character_id = ?'),
    listOfficialRows: db.prepare('SELECT * FROM official_skills ORDER BY ordinal ASC'),
    getOfficialRow: db.prepare('SELECT * FROM official_skills WHERE id = ?'),
    deleteOfficial: db.prepare('DELETE FROM official_skills'),
    insertOfficial: db.prepare(`INSERT INTO official_skills
      (id, ordinal, name, name_raw, profession, profession_code, tags_json, effect, notes, raw_text, fields_json, source_json, search_text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    countOfficialItems: db.prepare('SELECT COUNT(*) AS n FROM official_items'),
    listOfficialItemRows: db.prepare('SELECT * FROM official_items ORDER BY ordinal ASC'),
    getOfficialItemRow: db.prepare('SELECT * FROM official_items WHERE id = ?'),
    deleteOfficialItems: db.prepare('DELETE FROM official_items'),
    insertOfficialItem: db.prepare(`INSERT INTO official_items
      (id, ordinal, name, name_raw, sheet_name, sheet_code, kind, kind_label, quality, item_type, summary, effect, notes, raw_text, price_json, fields_json, source_json, search_text)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  };

  function getMeta(key, fallback = null) {
    const row = statements.getMeta.get(key);
    if (!row) return fallback;
    try { return JSON.parse(row.value); } catch (error) { return row.value; }
  }
  function setMeta(key, value) {
    statements.setMeta.run(key, JSON.stringify(value));
  }
  function inTransaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; }
    catch (error) { try { db.exec('ROLLBACK'); } catch (rollbackError) { /* preserve original */ } throw error; }
  }

  function replaceOfficialCatalog(rawSnapshot, { force = false } = {}) {
    const snapshot = normalizeSnapshot(rawSnapshot);
    const previousHash = getMeta('official.contentSha256', null);
    if (!force && previousHash && previousHash === snapshot.contentSha256 && statements.countOfficial.get().n > 0) {
      return { changed: false, skillCount: snapshot.skillCount, contentSha256: snapshot.contentSha256, syncedAt: getMeta('official.syncedAt', null) };
    }
    const now = new Date().toISOString();
    inTransaction(() => {
      statements.deleteOfficial.run();
      for (const entry of snapshot.skills) {
        const source = { ...entry.source, sheetName: entry.source.sheetName || entry.profession };
        statements.insertOfficial.run(
          entry.id, entry.ordinal, entry.name, entry.nameRaw, entry.profession, entry.professionCode,
          JSON.stringify(entry.tags), entry.effect, entry.notes, entry.rawText,
          JSON.stringify(entry.fields), JSON.stringify(source), searchTextFor(entry),
        );
      }
      setMeta('official.schemaVersion', snapshot.schemaVersion);
      setMeta('official.source', snapshot.source);
      setMeta('official.generatedAt', snapshot.generatedAt);
      setMeta('official.syncedAt', now);
      setMeta('official.contentSha256', snapshot.contentSha256);
      setMeta('official.skillCount', snapshot.skillCount);
      setMeta('official.professions', snapshot.professions);
    });
    return { changed: true, skillCount: snapshot.skillCount, contentSha256: snapshot.contentSha256, syncedAt: now };
  }

  function seedOfficialFromFile(file = snapshotPath) {
    const currentCount = statements.countOfficial.get().n;
    if (!file || !existsSync(file)) {
      if (currentCount) return { changed: false, skillCount: currentCount, note: 'snapshot missing; kept database catalog' };
      throw new Error('Official skills snapshot not found: ' + file);
    }
    const snapshot = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const result = replaceOfficialCatalog(snapshot, { force: forceSeed });
    return { ...result, sourceFile: file };
  }

  function replaceOfficialItemsCatalog(rawSnapshot, { force = false } = {}) {
    const snapshot = normalizeItemSnapshot(rawSnapshot);
    const previousHash = getMeta('officialItems.contentSha256', null);
    if (!force && previousHash && previousHash === snapshot.contentSha256 && statements.countOfficialItems.get().n > 0) {
      return { changed: false, itemCount: snapshot.itemCount, contentSha256: snapshot.contentSha256, syncedAt: getMeta('officialItems.syncedAt', null) };
    }
    const now = new Date().toISOString();
    inTransaction(() => {
      statements.deleteOfficialItems.run();
      for (const entry of snapshot.items) {
        statements.insertOfficialItem.run(
          entry.id, entry.ordinal, entry.name, entry.nameRaw, entry.sheetName, entry.sheetCode, entry.kind, entry.kindLabel,
          entry.quality, entry.type, entry.summary, entry.effect, entry.notes, entry.rawText,
          JSON.stringify(entry.price), JSON.stringify(entry.fields), JSON.stringify(entry.source), searchTextForItem(entry),
        );
      }
      setMeta('officialItems.schemaVersion', snapshot.schemaVersion);
      setMeta('officialItems.source', snapshot.source);
      setMeta('officialItems.generatedAt', snapshot.generatedAt);
      setMeta('officialItems.syncedAt', now);
      setMeta('officialItems.contentSha256', snapshot.contentSha256);
      setMeta('officialItems.itemCount', snapshot.itemCount);
      setMeta('officialItems.sheets', snapshot.sheets);
      setMeta('officialItems.pricePolicy', snapshot.pricePolicy);
    });
    return { changed: true, itemCount: snapshot.itemCount, contentSha256: snapshot.contentSha256, syncedAt: now };
  }

  function seedOfficialItemsFromFile(file = snapshotPath) {
    const currentCount = statements.countOfficialItems.get().n;
    if (!file || !existsSync(file)) {
      if (currentCount) return { changed: false, itemCount: currentCount, note: 'snapshot missing; kept database catalog' };
      throw new Error('Official items snapshot not found: ' + file);
    }
    const snapshot = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const result = replaceOfficialItemsCatalog(snapshot, { force: forceSeed });
    return { ...result, sourceFile: file };
  }

  function rowToOfficial(row) {
    return {
      id: row.id,
      name: row.name,
      nameRaw: row.name_raw ?? row.name,
      profession: row.profession,
      professionCode: row.profession_code,
      skillType: skillTypeFor(row.profession_code),
      tags: JSON.parse(row.tags_json),
      effect: row.effect,
      notes: row.notes,
      rawText: row.raw_text,
      fields: JSON.parse(row.fields_json),
      source: JSON.parse(row.source_json),
    };
  }

  function listOfficialSkills() {
    return statements.listOfficialRows.all().map(rowToOfficial);
  }
  function getOfficialSkill(id) {
    const row = statements.getOfficialRow.get(id);
    return row ? rowToOfficial(row) : null;
  }
  function officialMeta() {
    return {
      schemaVersion: getMeta('official.schemaVersion', 1),
      source: getMeta('official.source', {}),
      generatedAt: getMeta('official.generatedAt', null),
      syncedAt: getMeta('official.syncedAt', null),
      contentSha256: getMeta('official.contentSha256', null),
      skillCount: getMeta('official.skillCount', statements.countOfficial.get().n),
      professions: (getMeta('official.professions', []) || []).map(profession => {
        const definition = getSkillProfession(profession.code);
        return {
          ...profession,
          skillType: profession.skillType || (definition ? definition.skillType : ''),
          fields: Array.isArray(profession.fields) && profession.fields.length ? profession.fields : (definition ? definition.fields : []),
        };
      }),
      tags: (() => {
        const counts = new Map();
        for (const skill of listOfficialSkills()) for (const tag of skill.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
        return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh-CN')).map(([name, count]) => ({ name, count }));
      })(),
    };
  }
  function searchOfficialSkills({ q = '', profession = '', tag = '', limit = 100, offset = 0 } = {}) {
    const terms = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    let items = listOfficialSkills();
    if (profession) items = items.filter(item => item.profession === profession || item.professionCode === profession);
    if (tag) items = items.filter(item => item.tags.includes(tag));
    if (terms.length) {
      const haystack = new Map(items.map(item => [item.id, searchTextFor(item)]));
      items = items.filter(item => terms.every(term => haystack.get(item.id).includes(term)));
    }
    const total = items.length;
    const off = Math.max(0, Number.isInteger(Number(offset)) ? Number(offset) : 0);
    const lim = Math.min(200, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 100));
    return { total, limit: lim, offset: off, items: items.slice(off, off + lim) };
  }

  function rowToOfficialItem(row) {
    return {
      id: row.id,
      name: row.name,
      nameRaw: row.name_raw ?? row.name,
      sheetName: row.sheet_name,
      sheetCode: row.sheet_code,
      kind: row.kind,
      kindLabel: row.kind_label,
      quality: row.quality,
      type: row.item_type,
      summary: row.summary,
      effect: row.effect,
      notes: row.notes,
      rawText: row.raw_text,
      price: JSON.parse(row.price_json),
      fields: JSON.parse(row.fields_json),
      source: JSON.parse(row.source_json),
    };
  }

  function listOfficialItems() {
    return statements.listOfficialItemRows.all().map(rowToOfficialItem);
  }
  function getOfficialItem(id) {
    const row = statements.getOfficialItemRow.get(id);
    return row ? rowToOfficialItem(row) : null;
  }
  function officialItemsMeta() {
    const items = listOfficialItems();
    const priceSummary = { current: 0, legacy_era: 0, non_monetary: 0 };
    for (const item of items) if (Object.prototype.hasOwnProperty.call(priceSummary, item.price.status)) priceSummary[item.price.status] += 1;
    return {
      schemaVersion: getMeta('officialItems.schemaVersion', 1),
      source: getMeta('officialItems.source', {}),
      generatedAt: getMeta('officialItems.generatedAt', null),
      syncedAt: getMeta('officialItems.syncedAt', null),
      contentSha256: getMeta('officialItems.contentSha256', null),
      itemCount: getMeta('officialItems.itemCount', items.length),
      sheets: getMeta('officialItems.sheets', []),
      pricePolicy: getMeta('officialItems.pricePolicy', {}),
      priceSummary,
    };
  }
  function searchOfficialItems({ q = '', sheet = '', quality = '', priceStatus = '', limit = 200, offset = 0 } = {}) {
    const terms = String(q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    let items = listOfficialItems();
    if (sheet) items = items.filter(item => item.sheetName === sheet || item.sheetCode === sheet);
    if (quality) items = items.filter(item => item.quality === quality);
    if (priceStatus) items = items.filter(item => item.price.status === priceStatus);
    if (terms.length) {
      const haystack = new Map(items.map(item => [item.id, searchTextForItem(item)]));
      items = items.filter(item => terms.every(term => haystack.get(item.id).includes(term)));
    }
    const total = items.length;
    const off = Math.max(0, Number.isInteger(Number(offset)) ? Number(offset) : 0);
    const lim = Math.min(200, Math.max(1, Number.isInteger(Number(limit)) ? Number(limit) : 200));
    return { total, limit: lim, offset: off, items: items.slice(off, off + lim) };
  }

  function rowToRecord(row) {
    const character = normalizeCharacter(JSON.parse(row.data));
    character.updatedAt = row.updated_at;
    character.createdAt = row.created_at;
    return { character, revision: row.revision, updatedAt: row.updated_at };
  }
  function listCharacters() {
    return statements.listCharacterRows.all().map(row => {
      const character = normalizeCharacter(JSON.parse(row.data));
      return summarizeCharacter(character, row.revision, row.updated_at);
    });
  }
  function getCharacterRecord(id) {
    const row = statements.getCharacterRow.get(id);
    return row ? rowToRecord(row) : null;
  }
  function getCharacter(id) {
    const record = getCharacterRecord(id);
    if (!record) throw notFound('角色不存在：' + id);
    return record;
  }

  function createCharacter(raw, { id = null, name = null } = {}) {
    const incoming = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    let character = normalizeCharacter(incoming, name || (incoming.profile && incoming.profile.name) || '未命名角色');
    if (id !== null) {
      if (!isSafeId(id)) throw badRequest('角色 id 只能包含字母、数字、下划线和连字符');
      character.id = id;
    }
    if (name !== null) character.profile.name = String(name || '未命名角色');
    if (statements.getCharacterRow.get(character.id)) throw conflict('角色 id 已存在：' + character.id, 'already_exists');
    const now = Date.now();
    character = normalizeCharacter(character);
    character.createdAt = now;
    character.updatedAt = now;
    statements.insertCharacter.run(character.id, JSON.stringify(character), 1, now, now);
    return { character, revision: 1, updatedAt: now };
  }

  function parseRevisionHeader(value) {
    if (value === null || value === undefined || value === '') return null;
    const textValue = String(value).trim().replace(/^W\//, '').replace(/^"|"$/g, '');
    const parsed = Number(textValue);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : NaN;
  }

  function updateCharacter(id, raw, { baseRevision = null } = {}) {
    const current = getCharacter(id);
    const expected = parseRevisionHeader(baseRevision);
    if (Number.isNaN(expected)) throw badRequest('baseRevision / If-Match 必须是正整数修订号');
    if (expected !== null && expected !== current.revision) {
      throw new HttpError(409, 'revision_conflict', '角色已被其他写入更新，请先读取最新修订再合并', { currentRevision: current.revision });
    }
    const incoming = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const next = normalizeCharacter(incoming, current.character.profile.name);
    next.id = id;
    next.createdAt = current.character.createdAt;
    const now = Date.now();
    next.updatedAt = now;
    const nextRevision = current.revision + 1;
    const result = statements.updateCharacter.run(JSON.stringify(next), nextRevision, now, id, current.revision);
    if (result.changes !== 1) throw conflict('角色写入冲突，请重试', 'revision_conflict', { currentRevision: getCharacter(id).revision });
    return { character: next, revision: nextRevision, updatedAt: now };
  }

  function deleteCharacter(id) {
    return inTransaction(() => {
      // 外键 ON DELETE CASCADE 之外再显式清理一次，兼容未启用外键约束的 sql.js 环境。
      statements.deleteCharacterImages.run(id);
      const result = statements.deleteCharacter.run(id);
      if (result.changes !== 1) throw notFound('角色不存在：' + id);
      return { deleted: true, id };
    });
  }

  function cloneCharacter(id, { name = null } = {}) {
    return inTransaction(() => {
      const original = getCharacter(id);
      const copy = structuredClone(original.character);
      const newCharacterId = newId('char');
      copy.id = newCharacterId;
      if (!copy.profile || typeof copy.profile !== 'object') copy.profile = {};
      if (name !== null && String(name).trim()) copy.profile.name = String(name).trim();
      else copy.profile.name = (copy.profile.name || '未命名角色') + ' · 副本';
      const now = Date.now();

      // 复制全部 gallery 立绘并建立旧 id -> 新 id 映射（先插入父表 characters，再写子表 character_images 满足外键约束）。
      const galleryRows = statements.listGalleryImages.all(id);
      const idMap = new Map();
      const pendingGallery = [];
      const copiedMeta = [];
      for (const row of galleryRows) {
        const newImageId = newId('img');
        idMap.set(row.id, newImageId);
        const createdAt = Number(row.created_at) || now;
        const width = Number(row.width) || 0;
        const height = Number(row.height) || 0;
        const sizeBytes = Number(row.size_bytes) || 0;
        pendingGallery.push({ newImageId, row, width, height, sizeBytes, createdAt });
        copiedMeta.push({ id: newImageId, label: row.label || '', mime: row.mime, width, height, sizeBytes, createdAt });
      }
      if (copiedMeta.length) copy.profile.appearanceImages = copiedMeta.slice(0, MAX_CHARACTER_IMAGES);
      else delete copy.profile.appearanceImages;

      // 头像：有 avatar 行则整份复制二进制；否则回退到被映射的 gallery 图。
      const sourceProfile = original.character.profile || {};
      const sourceAvatarImageId = sourceProfile.avatarImageId || null;
      const mappedAvatarImageId = sourceAvatarImageId ? (idMap.get(sourceAvatarImageId) || null) : null;
      if (mappedAvatarImageId) copy.profile.avatarImageId = mappedAvatarImageId;
      else delete copy.profile.avatarImageId;

      const avatarRow = statements.getAvatarImageRow.get(id);
      if (avatarRow) {
        copy.profile.avatarUpdatedAt = now;
      } else if (mappedAvatarImageId) {
        copy.profile.avatarUpdatedAt = sourceProfile.avatarUpdatedAt || now;
      } else {
        delete copy.profile.avatarCrop;
        delete copy.profile.avatarUpdatedAt;
      }

      copy.createdAt = now;
      copy.updatedAt = now;
      const normalized = normalizeCharacter(copy);
      normalized.id = newCharacterId;
      normalized.createdAt = now;
      normalized.updatedAt = now;
      if (statements.getCharacterRow.get(newCharacterId)) throw conflict('角色 id 已存在：' + newCharacterId, 'already_exists');
      statements.insertCharacter.run(newCharacterId, JSON.stringify(normalized), 1, now, now);

      for (const item of pendingGallery) {
        statements.insertCharacterImage.run(
          item.newImageId, newCharacterId, 'gallery', item.row.label || '', item.row.mime,
          item.width, item.height, item.sizeBytes, item.row.data_base64, item.createdAt,
        );
      }
      if (avatarRow) {
        statements.upsertAvatarImage.run(
          'avatar_' + newCharacterId, newCharacterId, avatarRow.mime,
          Number(avatarRow.width) || 0, Number(avatarRow.height) || 0, Number(avatarRow.size_bytes) || 0,
          avatarRow.data_base64, now,
        );
      }
      return { character: normalized, revision: 1, updatedAt: now };
    });
  }

  function commitCharacterUpdate(current, character, id, now) {
    character.id = id;
    character.createdAt = current.character.createdAt;
    character.updatedAt = now;
    const normalized = normalizeCharacter(character);
    normalized.id = id;
    normalized.createdAt = current.character.createdAt;
    normalized.updatedAt = now;
    const nextRevision = current.revision + 1;
    const updated = statements.updateCharacter.run(JSON.stringify(normalized), nextRevision, now, id, current.revision);
    if (updated.changes !== 1) throw conflict('角色写入冲突，请重试', 'revision_conflict');
    return { character: normalized, revision: nextRevision, updatedAt: now };
  }

  function upsertAvatarImageRow(characterId, parsed, now, dims = {}) {
    statements.upsertAvatarImage.run(
      'avatar_' + characterId, characterId, parsed.mime,
      toImageDimension(dims.width), toImageDimension(dims.height), parsed.sizeBytes, parsed.base64, now,
    );
  }

  function applyAvatarProfile(character, imageId, avatarCrop, now) {
    if (!character.profile || typeof character.profile !== 'object') character.profile = {};
    character.profile.avatarImageId = imageId;
    character.profile.avatarUpdatedAt = now;
    const crop = normalizeAvatarCrop(avatarCrop);
    if (crop) character.profile.avatarCrop = crop;
    else delete character.profile.avatarCrop;
  }

  function clearAvatarProfile(character) {
    if (!character.profile || typeof character.profile !== 'object') return;
    delete character.profile.avatarImageId;
    delete character.profile.avatarCrop;
    delete character.profile.avatarUpdatedAt;
  }

  function addCharacterImage(characterId, payload = {}) {
    const options = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    return inTransaction(() => {
      const current = getCharacter(characterId);
      const countRow = statements.countCharacterImages.get(characterId);
      if ((countRow ? countRow.n : 0) >= MAX_CHARACTER_IMAGES) throw badRequest(`每个角色最多保存 ${MAX_CHARACTER_IMAGES} 张外貌图片`);
      const parsed = parseImageDataUrl(options.dataUrl);
      const now = Date.now();
      const imageId = newId('img');
      const meta = {
        id: imageId,
        label: toImageLabel(options.label),
        mime: parsed.mime,
        width: toImageDimension(options.width),
        height: toImageDimension(options.height),
        sizeBytes: parsed.sizeBytes,
        createdAt: now,
      };
      statements.insertCharacterImage.run(imageId, characterId, 'gallery', meta.label, meta.mime, meta.width, meta.height, meta.sizeBytes, parsed.base64, now);
      const character = structuredClone(current.character);
      if (!character.profile || typeof character.profile !== 'object') character.profile = {};
      if (options.setAsAvatar === true) {
        const avatarParsed = parseImageDataUrl(options.avatarDataUrl ? options.avatarDataUrl : options.dataUrl);
        upsertAvatarImageRow(characterId, avatarParsed, now, { width: meta.width, height: meta.height });
        applyAvatarProfile(character, imageId, options.avatarCrop, now);
      }
      // 以表内实际 gallery 行为准重建列表，保证 profile 元数据与图片二进制始终一致。
      character.profile.appearanceImages = statements.listGalleryImages.all(characterId).map(imageRowToMeta);
      const saved = commitCharacterUpdate(current, character, characterId, now);
      return { image: meta, ...saved };
    });
  }

  function getCharacterImage(characterId, imageId) {
    if (typeof imageId !== 'string' || !imageId) throw notFound('角色图片不存在：' + imageId);
    const row = statements.getGalleryImageRow.get(characterId, imageId);
    if (!row) throw notFound('角色图片不存在：' + imageId);
    const buffer = Buffer.from(row.data_base64, 'base64');
    return {
      id: row.id,
      mime: row.mime,
      buffer,
      sizeBytes: Number(row.size_bytes) || buffer.length,
      createdAt: Number(row.created_at) || 0,
    };
  }

  function listCharacterImagesWithData(characterId) {
    const current = getCharacter(characterId);
    const images = statements.listGalleryImages.all(characterId).map(row => ({
      ...imageRowToMeta(row),
      dataUrl: `data:${row.mime};base64,${row.data_base64}`,
    }));
    const profile = current.character.profile || {};
    const avatarRow = statements.getAvatarImageRow.get(characterId);
    let avatar = null;
    if (avatarRow) {
      avatar = {
        imageId: profile.avatarImageId || avatarRow.id,
        crop: profile.avatarCrop || null,
        dataUrl: `data:${avatarRow.mime};base64,${avatarRow.data_base64}`,
      };
    } else if (profile.avatarImageId) {
      const gallery = statements.getGalleryImageRow.get(characterId, profile.avatarImageId);
      if (gallery) {
        avatar = {
          imageId: profile.avatarImageId,
          crop: profile.avatarCrop || null,
          dataUrl: `data:${gallery.mime};base64,${gallery.data_base64}`,
        };
      }
    }
    return { images, avatar };
  }

  function setCharacterAvatar(characterId, payload = {}) {
    const options = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    return inTransaction(() => {
      const current = getCharacter(characterId);
      const imageId = options.imageId;
      const character = structuredClone(current.character);
      if (!character.profile || typeof character.profile !== 'object') character.profile = {};
      const now = Date.now();
      if (!imageId) {
        statements.deleteAvatarImages.run(characterId);
        clearAvatarProfile(character);
        return commitCharacterUpdate(current, character, characterId, now);
      }
      if (typeof imageId !== 'string') throw badRequest('imageId 必须是字符串');
      const sourceRow = statements.getCharacterImageRow.get(characterId, imageId);
      if (!sourceRow) throw notFound('角色图片不存在：' + imageId);
      const avatarParsed = options.avatarDataUrl
        ? parseImageDataUrl(options.avatarDataUrl)
        : { mime: sourceRow.mime, base64: sourceRow.data_base64, sizeBytes: Number(sourceRow.size_bytes) || 0 };
      upsertAvatarImageRow(characterId, avatarParsed, now, { width: sourceRow.width, height: sourceRow.height });
      applyAvatarProfile(character, imageId, options.avatarCrop, now);
      return commitCharacterUpdate(current, character, characterId, now);
    });
  }

  function getCharacterAvatar(characterId) {
    const current = getCharacter(characterId);
    // 优先返回裁剪后的独立 avatar 行。
    const avatarRow = statements.getAvatarImageRow.get(characterId);
    if (avatarRow) {
      const buffer = Buffer.from(avatarRow.data_base64, 'base64');
      return {
        mime: avatarRow.mime,
        buffer,
        updatedAt: current.character.profile.avatarUpdatedAt || Number(avatarRow.created_at) || current.updatedAt,
      };
    }
    // 回退：profile.avatarImageId 指向的 gallery 原图。
    const imageId = current.character.profile.avatarImageId;
    if (imageId) {
      const gallery = statements.getGalleryImageRow.get(characterId, imageId);
      if (gallery) {
        const buffer = Buffer.from(gallery.data_base64, 'base64');
        return {
          mime: gallery.mime,
          buffer,
          updatedAt: current.character.profile.avatarUpdatedAt || Number(gallery.created_at) || current.updatedAt,
        };
      }
    }
    throw notFound('角色头像不存在：' + characterId);
  }

  function deleteCharacterImage(characterId, imageId) {
    return inTransaction(() => {
      const current = getCharacter(characterId);
      if (typeof imageId !== 'string' || !imageId) throw notFound('角色图片不存在：' + imageId);
      const row = statements.getGalleryImageRow.get(characterId, imageId);
      if (!row) throw notFound('角色图片不存在：' + imageId);
      const now = Date.now();
      statements.deleteCharacterImageRow.run(characterId, imageId);
      const character = structuredClone(current.character);
      if (!character.profile || typeof character.profile !== 'object') character.profile = {};
      const list = Array.isArray(character.profile.appearanceImages) ? character.profile.appearanceImages : [];
      character.profile.appearanceImages = list.filter(item => !item || item.id !== imageId);
      if (character.profile.avatarImageId === imageId) {
        statements.deleteAvatarImages.run(characterId);
        clearAvatarProfile(character);
      }
      const saved = commitCharacterUpdate(current, character, characterId, now);
      return { deleted: true, imageId, ...saved };
    });
  }

  function mutateCharacter(id, mutator) {
    return inTransaction(() => {
      const current = getCharacter(id);
      const character = structuredClone(current.character);
      const result = mutator(character);
      character.id = id;
      character.createdAt = current.character.createdAt;
      const now = Date.now();
      character.updatedAt = now;
      const normalized = normalizeCharacter(character);
      normalized.id = id;
      normalized.createdAt = current.character.createdAt;
      normalized.updatedAt = now;
      const nextRevision = current.revision + 1;
      const updated = statements.updateCharacter.run(JSON.stringify(normalized), nextRevision, now, id, current.revision);
      if (updated.changes !== 1) throw conflict('角色写入冲突，请重试', 'revision_conflict');
      return { character: normalized, revision: nextRevision, updatedAt: now, ...(result || {}) };
    });
  }

  function assertSkillAffordable(character, incoming) {
    const projected = structuredClone(character);
    projected.skills = Array.isArray(projected.skills) ? projected.skills : [];
    projected.skills.push(incoming);
    if (!projected.skills.some(skill => skill.professionCode === 'qiyue' || skill.professionCode === 'miqi')) return;
    const derived = computeDerived(projected);
    const lacking = [];
    if (derived.sp.costExceeded) lacking.push('精神力上限不足以支付代偿／铸造魂力');
    if (derived.hp.costExceeded) lacking.push('生命值上限不足以支付代偿／铸造代价');
    const negativeAttrs = Object.values(derived.attributes).filter(attr => attr.total < 0).map(attr => attr.label);
    if (negativeAttrs.length) lacking.push('属性不足：' + [...new Set(negativeAttrs)].join('、'));
    if (lacking.length) {
      throw new HttpError(409, 'insufficient_payment',
        `无法支付「${incoming.name || '未命名技能'}」的代偿／铸造魂力：${lacking.join('；')}；技能尚未加入。`,
        { lacking, cost: derived.skillCosts, hp: { beforeCost: derived.hp.beforeCost, cost: derived.hp.cost }, sp: { beforeCost: derived.sp.beforeCost, cost: derived.sp.cost } });
    }
  }

  function addSkill(id, rawSkill) {
    const incoming = normalizeSkill(rawSkill);
    if (!incoming) throw badRequest('skill 必须是对象');
    if (!skillHasAnyContent(incoming)) throw badRequest('技能至少需要名称或任意一个技能栏目内容');
    const existing = getCharacter(id);
    if (existing.character.skills.some(skill => skill.id === incoming.id)) throw conflict('技能 id 已存在：' + incoming.id, 'already_exists');
    if (incoming.professionCode === 'yineng' && skillCategoryOf(incoming) === 'exclusive' && rawSkill && rawSkill.skillCategory === 'exclusive') {
      const limit = equipCapacity(existing.character, 'yineng', 'exclusive');
      if (exclusiveCount(existing.character) >= limit) {
        throw conflict(limit <= 0 ? '专属灵术需要异能者且达到3级才能原创。' : `专属灵术已达持有上限 ${limit}（异能者等级 ${existing.character.profile.level} 的一半，向下取整），无法再加入新的原创灵术。`, 'skill_limit_exceeded');
      }
    }
    if (incoming.professionCode && incoming.equipped === true && rawSkill && rawSkill.equipped === undefined) incoming.equipped = autoEquipForNewSkill(existing.character, incoming);
    assertSkillAffordable(existing.character, incoming);
    return mutateCharacter(id, character => {
      character.skills.push(incoming);
      return { skill: incoming };
    });
  }

  function addOfficialSkill(id, officialSkillId, options = {}) {
    if (typeof officialSkillId !== 'string' || !officialSkillId) throw badRequest('缺少 officialSkillId');
    const entry = getOfficialSkill(officialSkillId);
    if (!entry) throw notFound('官方技能不存在：' + officialSkillId);
    const current = getCharacter(id);
    const existing = current.character.skills.find(skill => skill.officialSkillId === officialSkillId);
    if (existing) return { ...current, skill: existing, alreadyPresent: true, officialSkill: entry };
    const created = skillFromOfficial(entry, options);
    created.equipped = autoEquipForNewSkill(current.character, created);
    assertSkillAffordable(current.character, created);
    return mutateCharacter(id, character => {
      character.skills.push(created);
      return { skill: created, alreadyPresent: false, officialSkill: entry };
    });
  }

  function addOfficialItem(id, officialItemId, { location = 'backpack' } = {}) {
    if (typeof officialItemId !== 'string' || !officialItemId) throw badRequest('缺少 officialItemId');
    if (location !== 'backpack' && location !== 'warehouse') throw badRequest('location 只能是 backpack 或 warehouse');
    const entry = getOfficialItem(officialItemId);
    if (!entry) throw notFound('官方物品不存在：' + officialItemId);
    const current = getCharacter(id);
    for (const existingLocation of ['backpack', 'warehouse']) {
      const existing = current.character.inventory[existingLocation].find(item => item.officialItemId === officialItemId);
      if (existing) return { ...current, item: existing, alreadyPresent: true, existingLocation, officialItem: entry };
    }
    const created = inventoryItemFromOfficial(entry, getMeta('officialItems.pricePolicy', {}), { location });
    return mutateCharacter(id, character => {
      character.inventory[location].push(created);
      return { item: created, alreadyPresent: false, location, officialItem: entry };
    });
  }

  function removeSkill(id, skillId) {
    return mutateCharacter(id, character => {
      const index = character.skills.findIndex(skill => skill.id === skillId);
      if (index < 0) throw notFound('技能不存在：' + skillId);
      const [removed] = character.skills.splice(index, 1);
      return { removed };
    });
  }

  function stats() {
    return {
      characters: statements.countCharacters.get().n,
      officialSkills: statements.countOfficial.get().n,
      officialContentSha256: getMeta('official.contentSha256', null),
      officialSyncedAt: getMeta('official.syncedAt', null),
      officialItems: statements.countOfficialItems.get().n,
      officialItemsContentSha256: getMeta('officialItems.contentSha256', null),
      officialItemsSyncedAt: getMeta('officialItems.syncedAt', null),
    };
  }
  function close() { try { db.close(); } catch (error) { /* already closed */ } }

  return {
    db, close, stats, replaceOfficialCatalog, seedOfficialFromFile, listOfficialSkills, getOfficialSkill, officialMeta, searchOfficialSkills,
    replaceOfficialItemsCatalog, seedOfficialItemsFromFile, listOfficialItems, getOfficialItem, officialItemsMeta, searchOfficialItems, addOfficialItem,
    listCharacters, getCharacter, getCharacterRecord, createCharacter, updateCharacter, deleteCharacter, cloneCharacter, duplicateCharacter: cloneCharacter, addSkill, addOfficialSkill, removeSkill,
    addCharacterImage, getCharacterImage, listCharacterImagesWithData, setCharacterAvatar, getCharacterAvatar, deleteCharacterImage,
    getMeta, setMeta,
  };
}
