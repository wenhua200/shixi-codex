/* Shared item helpers for structured inventory items, custom item formats,
 * starter-gear guidance and class-core carried gear.
 * Pure functions used by both the browser card and the Node backend:
 *   - normalize structured inventory items while staying compatible with the
 *     legacy { id, name, description, officialItemId? } records;
 *   - describe official catalog entries with the same snapshot text as before;
 *   - keep user-entered columns when switching item formats;
 *   - expose the Rulebook 1.1 starter gear lists for all eight classes and the
 *     reminder items granted by selected origin traits.
 * No network, no eval and no DOM: everything here is data and pure helpers.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.SHIXI_ITEM_TOOLS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_FORMAT_NAME = 30;
  var MAX_FORMAT_FIELD = 20;
  var MAX_FORMAT_FIELDS = 30;
  var MAX_ITEM_FIELDS = 40;
  var MAX_PREVIEW_LENGTH = 80;
  var MAX_SAFE_ID_LENGTH = 96;

  var PRICE_STATUSES = ['current', 'legacy_era', 'non_monetary'];

  var BUILTIN_ITEM_FORMATS = [
    { code: 'general', name: '通用物品', fields: [], columns: ['数量', '品质', '类型', '简介', '效果'] },
    { code: 'consumables', name: '消耗品', fields: [], columns: ['数量', '品质', '类型', '售价', '简介', '效果', 'PS'] },
    { code: 'armor', name: '装备 · 防具', fields: ['装备条件', '增益', '弱点率'], columns: ['品质', '类型', '售价', '装备条件', '增益', '弱点率', '简介', '效果'] },
    { code: 'weapon', name: '装备 · 武器', fields: ['武器分类/词条', '专精需求', '坚固度', '攻击伤害'], columns: ['品质', '类型', '售价', '武器分类/词条', '专精需求', '坚固度', '攻击伤害', '简介', '效果'] },
    { code: 'firearms', name: '装备 · 枪械', fields: ['专精需求', '属性需求', '基础命中率', '伤害', '装弹量', '射程'], columns: ['品质', '类型', '专精需求', '属性需求', '基础命中率', '伤害', '装弹量', '射程', '售价', '简介', '效果'] },
    { code: 'accessories', name: '装备 · 饰品', fields: ['坚固度', '攻击伤害'], columns: ['品质', '类型', '坚固度', '攻击伤害', '售价', '效果'] },
    { code: 'focuses', name: '装备 · 法器', fields: ['坚固度', '攻击伤害'], columns: ['品质', '类型', '坚固度', '攻击伤害', '售价', '效果'] },
    { code: 'spell-focus', name: '法术标志物', fields: [], columns: ['品质', '类型', '售价', '简介', '效果'] },
  ];

  // Keep the legacy enumerable shape (code/name/fields) of BUILTIN_ITEM_FORMATS
  // intact so older strict deepEqual assertions keep passing; the full ordered
  // column list stays directly readable as format.columns and is copied as a
  // normal enumerable property by allItemFormats()/findItemFormat().
  for (var builtinColumnIndex = 0; builtinColumnIndex < BUILTIN_ITEM_FORMATS.length; builtinColumnIndex += 1) {
    Object.defineProperty(BUILTIN_ITEM_FORMATS[builtinColumnIndex], 'columns', {
      value: BUILTIN_ITEM_FORMATS[builtinColumnIndex].columns,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }

  var BLANK_ITEM_FORMAT = {
    code: 'blank',
    name: '空白（仅名称，按需添加栏目）',
    fields: [],
    columns: [],
    builtin: true,
  };

  var CORE_COLUMN_META = {
    '数量': { key: 'quantity', prop: 'quantity', label: '数量', unitKey: 'unit', unitProp: 'unit' },
    '品质': { key: 'quality', prop: 'quality', label: '品质' },
    '类型': { key: 'type', prop: 'type', label: '类型' },
    '售价': { key: 'price', prop: 'price', label: '售价' },
    '简介': { key: 'summary', prop: 'summary', label: '简介' },
    '效果': { key: 'effect', prop: 'effect', label: '效果' },
    'PS': { key: 'notes', prop: 'notes', label: 'PS', aliases: ['备注', '备注 / PS', '备注/PS'] },
  };

  var QUICK_COLUMN_SUGGESTIONS = ['数量', '品质', '类型', '售价', '简介', '效果', 'PS'];

  var QUALITY_TIERS = [
    { tone: 'white', label: '白色', keywords: ['白'] },
    { tone: 'green', label: '绿色', keywords: ['绿'] },
    { tone: 'blue', label: '蓝色', keywords: ['蓝'] },
    { tone: 'purple', label: '紫色', keywords: ['紫'] },
    { tone: 'gold', label: '金橙色', keywords: ['金', '橙'] },
    { tone: 'red', label: '红色', keywords: ['红'] },
  ];

  var ITEM_PRICE_FALLBACK = {
    current: { label: '售价', description: '' },
    legacy_era: { label: '旧时代标价 · 新价格有待商议', description: '这是旧时代遗物的遗留标价；新价格有待商议，不代表现价，不用于自动结算。' },
    non_monetary: { label: '非卖品 · 非货币标价', description: '原表将物品标为非卖品、不可交易，其标价是风味叙事而非货币金额。' },
  };

  var OFFICIAL_SKIPPED_FIELD_MAP = {};
  ['名称', '品质', '类型', '售价', '价格', '简介', '效果', 'PS', '原始文本（复制用）'].forEach(function (key) {
    OFFICIAL_SKIPPED_FIELD_MAP[key] = true;
  });

  var SHEET_FORMAT_MAP = {
    consumables: 'consumables',
    armor: 'armor',
    accessories: 'accessories',
    firearms: 'firearms',
    focuses: 'focuses',
    'spell-focus': 'spell-focus',
    '消耗品': 'consumables',
    '装备-防具': 'armor',
    '装备-饰品': 'accessories',
    '装备-枪械': 'firearms',
    '装备-法器': 'focuses',
    '法术标志物': 'spell-focus',
  };

  function text(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  function looseText(value) {
    if (value === null || value === undefined) return '';
    return String(value);
  }

  function cleanLine(value) {
    return text(value).replace(/\s+/g, ' ');
  }

  function joinedText(value) {
    if (Array.isArray(value)) {
      return value.map(function (entry) { return text(entry); }).filter(Boolean).join('、');
    }
    return text(value);
  }

  function isSafeId(value, maxLength) {
    var limit = typeof maxLength === 'number' && maxLength > 0 ? maxLength : MAX_SAFE_ID_LENGTH;
    return typeof value === 'string' && value.length > 0 && value.length <= limit && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value);
  }

  function randomToken() {
    var time = Date.now().toString(36);
    var rand = Math.random().toString(36).slice(2, 10);
    return time + rand;
  }

  function makeId(prefix) {
    var head = typeof prefix === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(prefix) ? prefix : 'item';
    var id = head + '_' + randomToken();
    if (id.length > MAX_SAFE_ID_LENGTH) id = id.slice(0, MAX_SAFE_ID_LENGTH);
    return id;
  }

  function callIdFactory(idFactory, prefix) {
    if (typeof idFactory === 'function') {
      try {
        var made = idFactory(prefix);
        if (isSafeId(made)) return made;
      } catch (error) { /* fall through to the local generator */ }
    }
    return makeId(prefix);
  }

  function normalizeQuantity(value) {
    if (value === null || value === undefined) return 1;
    if (typeof value === 'string' && value.trim() === '') return 1;
    var number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number)) return 1;
    var rounded = Math.round((number + (number >= 0 ? Number.EPSILON : -Number.EPSILON)) * 100) / 100;
    if (!Number.isFinite(rounded)) return 1;
    if (rounded < 0) rounded = 0;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  function normalizePriceStatus(value) {
    var status = text(value);
    return PRICE_STATUSES.indexOf(status) >= 0 ? status : '';
  }

  function qualityTone(quality) {
    var source = text(quality);
    if (!source) return 'neutral';
    for (var i = 0; i < QUALITY_TIERS.length; i += 1) {
      var tier = QUALITY_TIERS[i];
      for (var j = 0; j < tier.keywords.length; j += 1) {
        if (source.indexOf(tier.keywords[j]) >= 0) return tier.tone;
      }
    }
    return 'neutral';
  }

  var COLUMN_ALIASES = {
    '备注': 'PS',
    '备注 / PS': 'PS',
    '备注/PS': 'PS',
    '备注／PS': 'PS',
  };

  function normalizeColumnName(value) {
    var label = cleanLine(value);
    if (!label) return '';
    if (label.toLowerCase() === 'ps') return 'PS';
    if (Object.prototype.hasOwnProperty.call(COLUMN_ALIASES, label)) return COLUMN_ALIASES[label];
    return label;
  }

  function normalizeActiveColumns(value) {
    if (!Array.isArray(value)) return null;
    var columns = [];
    var seen = {};
    for (var i = 0; i < value.length && columns.length < MAX_ITEM_FIELDS; i += 1) {
      var label = normalizeColumnName(value[i]);
      if (!label || seen[label] === true) continue;
      seen[label] = true;
      columns.push(label);
    }
    return columns;
  }

  function fieldEntriesForColumn(item, column) {
    var fields = normalizeItemFields(item && item.fields);
    var target = normalizeColumnName(column);
    var matched = [];
    for (var i = 0; i < fields.length; i += 1) {
      if (normalizeColumnName(fields[i].key) !== target) continue;
      matched.push(fields[i]);
    }
    return matched;
  }

  function columnHasContent(item, column) {
    if (!item || typeof item !== 'object') return false;
    var name = normalizeColumnName(column);
    if (!name) return false;
    if (Object.prototype.hasOwnProperty.call(CORE_COLUMN_META, name)) {
      if (name === '数量') {
        return normalizeQuantity(item.quantity) !== 1 || !!text(item.unit);
      }
      if (name === 'PS') {
        if (text(item.notes)) return true;
        var noteFields = fieldEntriesForColumn(item, 'PS');
        for (var n = 0; n < noteFields.length; n += 1) {
          if (text(noteFields[n].value)) return true;
        }
        return false;
      }
      return !!text(item[CORE_COLUMN_META[name].key]);
    }
    var entries = fieldEntriesForColumn(item, name);
    for (var i = 0; i < entries.length; i += 1) {
      if (text(entries[i].value)) return true;
    }
    return false;
  }

  function presentColumnLabels(item) {
    var labels = [];
    var seen = {};
    function add(label) {
      var name = normalizeColumnName(label);
      if (!name || seen[name] === true) return;
      seen[name] = true;
      labels.push(name);
    }
    for (var i = 0; i < QUICK_COLUMN_SUGGESTIONS.length; i += 1) {
      var column = QUICK_COLUMN_SUGGESTIONS[i];
      if (columnHasContent(item, column)) add(column);
    }
    var fields = normalizeItemFields(item && item.fields);
    for (var f = 0; f < fields.length; f += 1) {
      if (!fields[f].key || !fields[f].value) continue;
      add(fields[f].key);
    }
    return labels;
  }

  function formatTemplateColumns(format) {
    if (!format) return [];
    if (format.code === 'blank') return [];
    if (format.builtin === false) return Array.isArray(format.fields) ? format.fields.slice() : [];
    if (Array.isArray(format.columns)) return format.columns.slice();
    return Array.isArray(format.fields) ? format.fields.slice() : [];
  }

  function resolveItemColumns(item, customFormats) {
    var source = item && typeof item === 'object' ? item : {};
    var columns = [];
    var seen = {};
    function add(label) {
      var name = normalizeColumnName(label);
      if (!name || seen[name] === true) return;
      seen[name] = true;
      columns.push(name);
    }
    function addPresentCore() {
      for (var i = 0; i < QUICK_COLUMN_SUGGESTIONS.length; i += 1) {
        var column = QUICK_COLUMN_SUGGESTIONS[i];
        if (!columnHasContent(source, column)) continue;
        add(column);
      }
    }
    function addFieldColumns(onlyWithValue) {
      var fields = normalizeItemFields(source.fields);
      for (var i = 0; i < fields.length; i += 1) {
        if (!fields[i].key) continue;
        if (onlyWithValue && !fields[i].value) continue;
        add(fields[i].key);
      }
    }
    if (Array.isArray(source.activeColumns)) {
      for (var a = 0; a < source.activeColumns.length; a += 1) add(source.activeColumns[a]);
      addPresentCore();
      addFieldColumns(true);
      return columns;
    }
    var formatCode = text(source.formatCode) || 'general';
    var format = findItemFormat(formatCode, customFormats);
    if (formatCode === 'blank' || (format && format.code === 'blank')) {
      addPresentCore();
      addFieldColumns(true);
      return columns;
    }
    var base = formatTemplateColumns(format);
    for (var b = 0; b < base.length; b += 1) add(base[b]);
    if (format && format.builtin === false) {
      addPresentCore();
      addFieldColumns(false);
    } else {
      addFieldColumns(false);
      addPresentCore();
    }
    return columns;
  }

  function createBlankInventoryItem(idFactory) {
    return normalizeInventoryItem({ formatCode: 'blank', activeColumns: [] }, idFactory);
  }

  function normalizeCustomItemFormat(raw, idFactory) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    var name = cleanLine(raw.name).slice(0, MAX_FORMAT_NAME).trim();
    if (!name) return null;
    var rawFields = Array.isArray(raw.fields) ? raw.fields : [];
    var fields = [];
    var seen = {};
    for (var i = 0; i < rawFields.length && fields.length < MAX_FORMAT_FIELDS; i += 1) {
      var item = rawFields[i];
      var rawLabel = '';
      if (typeof item === 'string') rawLabel = item;
      else if (item && typeof item === 'object') rawLabel = item.key !== undefined && item.key !== null ? item.key : item.name;
      var label = cleanLine(rawLabel).slice(0, MAX_FORMAT_FIELD).trim();
      if (!label || seen[label] === true) continue;
      seen[label] = true;
      fields.push(label);
    }
    var id = isSafeId(raw.id) ? raw.id : callIdFactory(idFactory, 'format');
    return { id: id, name: name, fields: fields };
  }

  function allItemFormats(customFormats) {
    var formats = [];
    var used = {};
    for (var b = 0; b < BUILTIN_ITEM_FORMATS.length; b += 1) {
      var builtin = BUILTIN_ITEM_FORMATS[b];
      used[builtin.code] = true;
      formats.push({ code: builtin.code, name: builtin.name, fields: builtin.fields.slice(), columns: Array.isArray(builtin.columns) ? builtin.columns.slice() : [], builtin: true });
    }
    if (!Array.isArray(customFormats)) return formats;
    for (var i = 0; i < customFormats.length; i += 1) {
      var index = i;
      var format = normalizeCustomItemFormat(customFormats[i], function (prefix) { return prefix + '_' + (index + 1); });
      if (!format || used[format.id] === true) continue;
      used[format.id] = true;
      formats.push({ id: format.id, name: format.name, fields: format.fields.slice(), builtin: false });
    }
    return formats;
  }

  function findItemFormat(formatCode, customFormats) {
    var hasInput = formatCode !== null && formatCode !== undefined;
    var code = hasInput ? text(formatCode) : null;
    if (code === 'blank' || (hasInput && code === '')) return BLANK_ITEM_FORMAT;
    var formats = allItemFormats(customFormats);
    for (var i = 0; i < formats.length; i += 1) {
      if (formats[i].code === code || formats[i].id === code) return formats[i];
    }
    for (var j = 0; j < formats.length; j += 1) {
      if (formats[j].code === 'general') return formats[j];
    }
    return { code: 'general', name: '通用物品', fields: [], columns: ['数量', '品质', '类型', '简介', '效果'], builtin: true };
  }

  function normalizeItemFields(rawFields) {
    var fields = [];
    if (Array.isArray(rawFields)) {
      for (var i = 0; i < rawFields.length && fields.length < MAX_ITEM_FIELDS; i += 1) {
        var raw = rawFields[i];
        var key = '';
        var value = '';
        if (typeof raw === 'string') {
          key = text(raw);
        } else if (raw && typeof raw === 'object') {
          key = text(raw.key);
          value = text(raw.value);
        }
        if (!key && !value) continue;
        fields.push({ key: key, value: value });
      }
      return fields;
    }
    if (rawFields && typeof rawFields === 'object') {
      var keys = Object.keys(rawFields);
      for (var j = 0; j < keys.length && fields.length < MAX_ITEM_FIELDS; j += 1) {
        var mapKey = text(keys[j]);
        var mapValue = text(rawFields[keys[j]]);
        if (!mapKey && !mapValue) continue;
        fields.push({ key: mapKey, value: mapValue });
      }
    }
    return fields;
  }

  function normalizeInventoryItem(raw, idFactory) {
    var source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var item = {
      id: isSafeId(source.id) ? source.id : callIdFactory(idFactory, 'item'),
      name: text(source.name),
      description: looseText(source.description),
      formatCode: text(source.formatCode) || 'general',
      quantity: normalizeQuantity(source.quantity),
      unit: text(source.unit),
      quality: text(source.quality),
      type: text(source.type),
      price: text(source.price),
      summary: text(source.summary),
      effect: text(source.effect),
      notes: text(source.notes),
      fields: normalizeItemFields(source.fields),
    };
    if (Array.isArray(source.activeColumns)) {
      item.activeColumns = normalizeActiveColumns(source.activeColumns);
    }
    var priceStatus = normalizePriceStatus(source.priceStatus);
    if (priceStatus) item.priceStatus = priceStatus;
    var priceNote = text(source.priceNote);
    if (priceNote) item.priceNote = priceNote;
    var officialItemId = text(source.officialItemId);
    if (officialItemId) item.officialItemId = officialItemId;
    var sourceNote = text(source.sourceNote);
    if (sourceNote) item.sourceNote = sourceNote;
    var linkageTargets = text(source.linkageTargets).slice(0, 300).trim();
    if (linkageTargets) item.linkageTargets = linkageTargets;
    return item;
  }

  function officialFieldPairs(rawFields) {
    var pairs = [];
    if (Array.isArray(rawFields)) {
      for (var i = 0; i < rawFields.length; i += 1) {
        var item = rawFields[i];
        if (!item || typeof item !== 'object') continue;
        var key = item.key !== undefined && item.key !== null ? item.key : item.name;
        var value = item.value !== undefined && item.value !== null ? item.value : item.text;
        if (key === undefined || key === null) continue;
        pairs.push([String(key), value]);
      }
    } else if (rawFields && typeof rawFields === 'object') {
      var keys = Object.keys(rawFields);
      for (var j = 0; j < keys.length; j += 1) pairs.push([keys[j], rawFields[keys[j]]]);
    }
    return pairs;
  }

  function isSkippedOfficialField(key) {
    return OFFICIAL_SKIPPED_FIELD_MAP[key] === true || key.indexOf('前面玩意') === 0;
  }

  function formatCodeFromSheet(entry) {
    var code = text(entry.sheetCode);
    if (Object.prototype.hasOwnProperty.call(SHEET_FORMAT_MAP, code)) return SHEET_FORMAT_MAP[code];
    var name = text(entry.sheetName);
    if (Object.prototype.hasOwnProperty.call(SHEET_FORMAT_MAP, name)) return SHEET_FORMAT_MAP[name];
    return 'general';
  }

  function resolvePricePolicy(pricePolicy, status) {
    var configured = pricePolicy && pricePolicy.statuses && typeof pricePolicy.statuses === 'object' ? pricePolicy.statuses[status] : null;
    var fallback = ITEM_PRICE_FALLBACK[status] || ITEM_PRICE_FALLBACK.current;
    if (!configured || typeof configured !== 'object') return { label: fallback.label, description: fallback.description };
    var label = configured.label === null || configured.label === undefined || String(configured.label) === '' ? fallback.label : String(configured.label);
    var description = configured.description === null || configured.description === undefined ? fallback.description : String(configured.description);
    return { label: label, description: description };
  }

  function officialPriceRaw(entry) {
    if (entry.price && typeof entry.price === 'object') {
      return entry.price.raw === null || entry.price.raw === undefined ? '' : String(entry.price.raw);
    }
    if (entry.price === null || entry.price === undefined) return '';
    return String(entry.price);
  }

  function buildOfficialDescription(entry, status, policy, fileName, sheetName) {
    var lines = [];
    var quality = entry.quality === null || entry.quality === undefined ? '' : String(entry.quality);
    var type = entry.type === null || entry.type === undefined ? '' : String(entry.type);
    var titleBits = [];
    if (quality) titleBits.push('品质：' + quality);
    if (type) titleBits.push('类型：' + type);
    lines.push('【' + (entry.name === null || entry.name === undefined ? '' : String(entry.name)) + '】');
    if (titleBits.length) lines.push(titleBits.join(' · '));
    var priceLabel = status === 'current' ? '售价' : '官方标价（' + policy.label + '）';
    lines.push(priceLabel + '：' + (entry.price ? officialPriceRaw(entry) : '未标明'));
    if (status === 'legacy_era' || status === 'non_monetary') lines.push('※ ' + policy.description);
    var pairs = officialFieldPairs(entry.fields);
    for (var i = 0; i < pairs.length; i += 1) {
      var key = pairs[i][0];
      if (isSkippedOfficialField(key)) continue;
      var rawValue = pairs[i][1];
      var cleaned = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
      if (cleaned) lines.push(key + '：' + cleaned);
    }
    var summary = entry.summary === null || entry.summary === undefined ? '' : String(entry.summary);
    if (summary) lines.push('简介：' + summary);
    var effect = entry.effect === null || entry.effect === undefined ? '' : String(entry.effect);
    if (effect) lines.push('效果：' + effect);
    var notes = entry.notes === null || entry.notes === undefined ? '' : String(entry.notes);
    if (notes) lines.push('PS：' + notes);
    lines.push('—— 来源：腾讯文档《' + fileName + '》· ' + sheetName + '。加入后为角色自己的可编辑副本，不回写在线表。');
    return lines.join('\n');
  }

  function structuredFieldsFromOfficial(entry, templateFields) {
    var pairs = officialFieldPairs(entry.fields);
    var collected = [];
    var valueByKey = {};
    for (var i = 0; i < pairs.length; i += 1) {
      var key = text(pairs[i][0]);
      if (!key || isSkippedOfficialField(key)) continue;
      var value = text(pairs[i][1]);
      if (!value) continue;
      if (Object.prototype.hasOwnProperty.call(valueByKey, key)) continue;
      valueByKey[key] = value;
      collected.push(key);
    }
    var fields = [];
    var emitted = {};
    var order = Array.isArray(templateFields) ? templateFields : [];
    for (var t = 0; t < order.length; t += 1) {
      var templateKey = text(order[t]);
      if (!templateKey || emitted[templateKey] === true) continue;
      if (!Object.prototype.hasOwnProperty.call(valueByKey, templateKey)) continue;
      emitted[templateKey] = true;
      fields.push({ key: templateKey, value: valueByKey[templateKey] });
    }
    for (var c = 0; c < collected.length; c += 1) {
      var extraKey = collected[c];
      if (emitted[extraKey] === true) continue;
      emitted[extraKey] = true;
      fields.push({ key: extraKey, value: valueByKey[extraKey] });
    }
    return fields;
  }

  function structuredFromOfficialEntry(entry, pricePolicy, idFactory) {
    if (!entry || typeof entry !== 'object') return null;
    var status = normalizePriceStatus(entry.price && typeof entry.price === 'object' ? entry.price.status : '');
    if (!status) status = 'current';
    var policy = resolvePricePolicy(pricePolicy, status);
    var source = entry.source && typeof entry.source === 'object' ? entry.source : {};
    var fileName = text(source.fileName) || '物品列表';
    var sheetName = text(source.sheetName) || text(entry.sheetName);
    var formatCode = formatCodeFromSheet(entry);
    var format = findItemFormat(formatCode, []);
    var description = buildOfficialDescription(entry, status, policy, fileName, sheetName);
    var priceNote = '';
    if (status === 'legacy_era' || status === 'non_monetary') priceNote = policy.description;
    var raw = {
      name: entry.name,
      description: description,
      formatCode: formatCode,
      quantity: entry.quantity === undefined || entry.quantity === null || entry.quantity === '' ? 1 : entry.quantity,
      unit: entry.unit,
      quality: entry.quality,
      type: entry.type,
      price: officialPriceRaw(entry),
      summary: entry.summary,
      effect: entry.effect,
      notes: entry.notes,
      fields: structuredFieldsFromOfficial(entry, format.fields),
      priceStatus: status,
      priceNote: priceNote,
      officialItemId: entry.id,
      sourceNote: '腾讯文档《' + fileName + '》· ' + sheetName,
    };
    return normalizeInventoryItem(raw, idFactory);
  }

  function syncFieldsList(existingFields, formatFields) {
    var existing = normalizeItemFields(existingFields);
    var templateKeys = {};
    var templateOrder = [];
    for (var t = 0; t < formatFields.length; t += 1) {
      var label = text(formatFields[t]);
      if (!label || templateKeys[label] === true) continue;
      templateKeys[label] = true;
      templateOrder.push(label);
    }
    var valueByKey = {};
    var extraOrder = [];
    var keyless = [];
    for (var i = 0; i < existing.length; i += 1) {
      var entry = existing[i];
      if (!entry.key) {
        if (entry.value) keyless.push({ key: '', value: entry.value });
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(valueByKey, entry.key)) {
        if (!valueByKey[entry.key] && entry.value) valueByKey[entry.key] = entry.value;
        continue;
      }
      valueByKey[entry.key] = entry.value;
      if (templateKeys[entry.key] !== true) extraOrder.push(entry.key);
    }
    var fields = [];
    for (var k = 0; k < templateOrder.length; k += 1) {
      var templateKey = templateOrder[k];
      fields.push({ key: templateKey, value: Object.prototype.hasOwnProperty.call(valueByKey, templateKey) ? valueByKey[templateKey] : '' });
    }
    for (var e = 0; e < extraOrder.length; e += 1) {
      var extraKey = extraOrder[e];
      if (!valueByKey[extraKey]) continue;
      fields.push({ key: extraKey, value: valueByKey[extraKey] });
    }
    for (var c = 0; c < keyless.length; c += 1) fields.push(keyless[c]);
    return fields;
  }

  function syncItemFieldsForFormat(item, nextFormatCode, customFormats) {
    var fieldsOnly = Array.isArray(item);
    var source = fieldsOnly ? { fields: item } : (item && typeof item === 'object' ? item : {});
    var format = findItemFormat(nextFormatCode, customFormats);
    var formatFields = format && Array.isArray(format.fields) ? format.fields : [];
    var fields = syncFieldsList(source.fields, formatFields);
    if (fieldsOnly) return fields.slice(0, MAX_ITEM_FIELDS);
    var next = normalizeInventoryItem(source);
    next.formatCode = format.builtin ? format.code : (format.id || text(nextFormatCode) || 'general');
    next.fields = fields.slice(0, MAX_ITEM_FIELDS);
    var active = [];
    var seen = {};
    function addColumn(label) {
      var name = normalizeColumnName(label);
      if (!name || seen[name] === true) return;
      seen[name] = true;
      active.push(name);
    }
    if (format.code === 'blank') {
      var existingForBlank = presentColumnLabels(next);
      for (var p = 0; p < existingForBlank.length; p += 1) addColumn(existingForBlank[p]);
    } else {
      var templateColumns = formatTemplateColumns(format);
      for (var t = 0; t < templateColumns.length; t += 1) addColumn(templateColumns[t]);
      var existingPresent = presentColumnLabels(next);
      for (var e = 0; e < existingPresent.length; e += 1) addColumn(existingPresent[e]);
    }
    next.activeColumns = active.slice(0, MAX_ITEM_FIELDS);
    return next;
  }

  var ITEM_FIELD_ALIASES = {
    '名称': '名称',
    '物品名称': '名称',
    '品质': '品质',
    '品级': '品质',
    '稀有度': '品质',
    '类型': '类型',
    '物品类型': '类型',
    '物品分类': '类型',
    '分类': '类型',
    '售价': '售价',
    '价格': '售价',
    '标价': '售价',
    '数量': '数量',
    '简介': '简介',
    '描述': '简介',
    '背景': '简介',
    '说明': '简介',
    '效果': '效果',
    '功能': '效果',
    '特性': '效果',
    '能力': '效果',
    'PS': 'PS',
    'ps': 'PS',
    '备注': 'PS',
    '附注': 'PS',
    '备注 / PS': 'PS',
    '备注/PS': 'PS',
    '备注／PS': 'PS',
  };

  var ITEM_TYPE_TAG_RE = /法术标志物|标志物|法器|魔杖|法杖|饰品|素材制品|丹药|魔药|药水|枪械|枪炮|防具|武器|消耗品/;
  var ITEM_EFFECT_START_RE = /^(?:服用|饮用|食用|涂在|外用药|每次服用|穿戴|装备时|佩戴时|发射时|攻击时|投掷时|启动时|使用时|消耗|注射|激活|装入)/;
  var ITEM_EFFECT_INLINE_CUE_RE = /(?:服用后|服用时|每次服用|发射时|穿戴时|佩戴时|攻击时|投掷时|使用时|涂在)/;
  var ITEM_EFFECT_KEYWORD_RE = /[你]|[0-9０-９]+\s*点|恢复|造成|免疫|解除|失效|抵抗|减免|减伤|增幅|伤害|持续|命中|触发|转化为/;

  function itemTextLines(rawText) {
    var source = looseText(rawText).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var rawLines = source.split('\n');
    var lines = [];
    for (var i = 0; i < rawLines.length; i += 1) {
      var line = text(rawLines[i]);
      if (line) lines.push(line);
    }
    return lines;
  }

  function stripNameBrackets(value) {
    var name = text(value);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']']];
    for (var i = 0; i < pairs.length; i += 1) {
      if (name.length >= 2 && name.charAt(0) === pairs[i][0] && name.charAt(name.length - 1) === pairs[i][1]) {
        return name.slice(1, -1).trim();
      }
    }
    return name;
  }

  function unwrapFieldBrackets(value) {
    var line = text(value);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']']];
    for (var i = 0; i < pairs.length; i += 1) {
      if (line.charAt(0) !== pairs[i][0]) continue;
      line = line.slice(1);
      if (line.charAt(line.length - 1) === pairs[i][1]) line = line.slice(0, -1);
      return line.trim();
    }
    return line;
  }

  function splitItemLabelLine(value) {
    var line = unwrapFieldBrackets(value);
    var match = /^([^:：]{1,16})[:：]([\s\S]*)$/.exec(line);
    if (!match) return null;
    var label = cleanLine(match[1]);
    if (!label) return null;
    if (/[，。；;！？!?、,…()（）「」『』【】〖〗\[\]“”"]/.test(label)) return null;
    return { label: label, value: text(match[2]) };
  }

  function normalizeItemFieldLabel(label) {
    var clean = cleanLine(label);
    if (!clean) return '';
    if (Object.prototype.hasOwnProperty.call(ITEM_FIELD_ALIASES, clean)) return ITEM_FIELD_ALIASES[clean];
    if (clean.toLowerCase() === 'ps') return 'PS';
    return clean;
  }

  function standaloneTagContent(line) {
    var match = /^[「『](.+)[」』]$/.exec(text(line));
    return match ? cleanLine(match[1]) : '';
  }

  function standaloneParenContent(line) {
    var match = /^[（(](.+)[）)]$/.exec(text(line));
    return match ? text(match[1]) : '';
  }

  function qualityFromParen(content) {
    var clean = cleanLine(content);
    if (!clean) return '';
    if (/品质$/.test(clean) && clean.length > 2) return clean.slice(0, -2).trim();
    if (clean.length <= 12) {
      for (var i = 0; i < QUALITY_TIERS.length; i += 1) {
        var keywords = QUALITY_TIERS[i].keywords;
        for (var j = 0; j < keywords.length; j += 1) {
          if (clean.indexOf(keywords[j]) >= 0) return clean;
        }
      }
    }
    return '';
  }

  function parseQuantityText(value) {
    var source = text(value);
    var match = /^([0-9]+(?:\.[0-9]+)?)\s*(.*)$/.exec(source);
    if (match) return { quantity: Number(match[1]), unit: text(match[2]) };
    return { quantity: 1, unit: source };
  }

  function splitImplicitEffect(lines) {
    var summary = [];
    var effect = [];
    var effectStarted = false;
    for (var i = 0; i < lines.length; i += 1) {
      var line = text(lines[i]);
      if (!line) continue;
      if (effectStarted) {
        effect.push(line);
        continue;
      }
      if (/^[「『]/.test(line) || ITEM_EFFECT_START_RE.test(line)) {
        effectStarted = true;
        effect.push(line);
        continue;
      }
      var inlineCue = ITEM_EFFECT_INLINE_CUE_RE.exec(line);
      if (inlineCue && inlineCue.index > 0) {
        var prefix = line.slice(0, inlineCue.index).replace(/[，,。.；;：:、\s]+$/, '').trim();
        if (prefix) summary.push(prefix);
        effectStarted = true;
        effect.push(line.slice(inlineCue.index).trim());
        continue;
      }
      if (i > 0 && ITEM_EFFECT_KEYWORD_RE.test(line)) {
        effectStarted = true;
        effect.push(line);
        continue;
      }
      summary.push(line);
    }
    return { summary: summary, effect: effect };
  }

  function detectItemFormat(rawText, customFormats) {
    var lines = itemTextLines(rawText);
    var labels = {};
    var typeParts = [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var parenContent = standaloneParenContent(line);
      if (parenContent !== '') continue;
      var tagContent = standaloneTagContent(line);
      if (tagContent) {
        if (ITEM_TYPE_TAG_RE.test(tagContent)) typeParts.push(tagContent);
        continue;
      }
      var parts = splitItemLabelLine(line);
      if (!parts) continue;
      var canonical = normalizeItemFieldLabel(parts.label);
      if (canonical !== '名称') labels[canonical] = true;
      if (canonical === '类型' && parts.value) typeParts.push(parts.value);
    }

    var allFormats = allItemFormats(customFormats);
    var customList = [];
    for (var f = 0; f < allFormats.length; f += 1) {
      if (allFormats[f].builtin === false) customList.push(allFormats[f]);
    }
    var bestCustom = null;
    var bestHits = 0;
    for (var c = 0; c < customList.length; c += 1) {
      var customFields = customList[c].fields || [];
      var hits = 0;
      var hitSeen = {};
      for (var cf = 0; cf < customFields.length; cf += 1) {
        var column = normalizeColumnName(customFields[cf]);
        if (!column || hitSeen[column] === true) continue;
        if (labels[column] !== true) continue;
        hitSeen[column] = true;
        hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestCustom = customList[c];
      }
    }
    if (bestCustom && bestHits >= 2) {
      return { code: bestCustom.id, name: bestCustom.name, confident: true };
    }

    var scores = {
      firearms: 0,
      armor: 0,
      weapon: 0,
      focuses: 0,
      accessories: 0,
      consumables: 0,
      'spell-focus': 0,
    };
    function add(code, weight) { scores[code] += weight; }
    if (labels['装弹量']) add('firearms', 2);
    if (labels['射程']) add('firearms', 2);
    if (labels['基础命中率']) add('firearms', 2);
    if (labels['装备条件']) add('armor', 2);
    if (labels['弱点率']) add('armor', 2);
    if (labels['武器分类/词条']) add('weapon', 2);
    if (labels['武器分类']) add('weapon', 2);
    if (labels['容量']) add('consumables', 2);

    var typeText = typeParts.join(' ');
    if (typeText) {
      if (/法术标志物|标志物/.test(typeText)) add('spell-focus', 3);
      if (/枪械|枪炮|火器/.test(typeText)) add('firearms', 3);
      if (/防具/.test(typeText)) add('armor', 3);
      if (/法器|魔杖|法杖/.test(typeText)) add('focuses', 3);
      if (/饰品|素材制品/.test(typeText)) add('accessories', 3);
      if (/丹药|魔药|药水|消耗品|药剂/.test(typeText)) add('consumables', 3);
      if (/武器/.test(typeText) && !/枪械|枪炮|火器|法器|魔杖|法杖/.test(typeText)) add('weapon', 3);
    }

    var whole = lines.join('\n');
    if (/法术标志物|标志物/.test(whole)) add('spell-focus', 1);
    if (/法器|魔杖|法杖/.test(whole)) add('focuses', 1);
    if (/饰品|素材制品/.test(whole)) add('accessories', 1);
    if (/丹药|魔药|药水/.test(whole)) add('consumables', 1);
    if (/枪械|枪炮|火器/.test(whole)) add('firearms', 1);
    if (/防具/.test(whole)) add('armor', 1);
    if (/武器/.test(whole) && !/法术标志物|标志物|法器|魔杖|法杖/.test(whole)) add('weapon', 1);

    var order = ['spell-focus', 'firearms', 'armor', 'weapon', 'focuses', 'accessories', 'consumables'];
    var bestCode = '';
    var bestScore = 0;
    for (var k = 0; k < order.length; k += 1) {
      var code = order[k];
      if (scores[code] > bestScore) {
        bestScore = scores[code];
        bestCode = code;
      }
    }
    if (!bestCode) {
      return { code: 'blank', name: BLANK_ITEM_FORMAT.name, confident: false };
    }
    var format = findItemFormat(bestCode, []);
    return {
      code: bestCode,
      name: format && format.name ? format.name : BLANK_ITEM_FORMAT.name,
      confident: bestScore >= 2,
    };
  }

  function parseItemText(rawText, formatCode, customFormats) {
    if (Array.isArray(formatCode)) {
      customFormats = formatCode;
      formatCode = '';
    }
    var lines = itemTextLines(rawText);
    var name = '';
    var startIndex = 0;
    if (lines.length) {
      var firstLabel = splitItemLabelLine(lines[0]);
      if (firstLabel && normalizeItemFieldLabel(firstLabel.label) === '名称') {
        name = firstLabel.value;
      } else {
        name = stripNameBrackets(lines[0]);
      }
      startIndex = 1;
    }

    var prefillQuality = '';
    var prefillType = '';
    var nonMonetaryHints = [];
    var blocks = { quality: [], type: [], price: [], quantity: [], summary: [], effect: [], notes: [] };
    var customFields = [];
    var current = null;
    var hasSummary = false;
    var hasExplicitEffect = false;
    var strayLines = [];

    function appendToCurrent(line) {
      if (!current) {
        strayLines.push(line);
        return;
      }
      if (current.kind === 'core') {
        blocks[current.key].push(line);
      } else if (current.kind === 'field') {
        current.field.lines.push(line);
      }
    }

    for (var i = startIndex; i < lines.length; i += 1) {
      var line = lines[i];
      var parenContent = standaloneParenContent(line);
      if (parenContent !== '') {
        if (/非卖品|不可交易/.test(parenContent)) {
          nonMonetaryHints.push(parenContent);
          current = null;
          continue;
        }
        var parenQuality = qualityFromParen(parenContent);
        if (parenQuality) {
          if (!prefillQuality) prefillQuality = parenQuality;
          current = null;
          continue;
        }
        strayLines.push(line);
        current = null;
        continue;
      }
      var tagContent = standaloneTagContent(line);
      if (tagContent) {
        if (ITEM_TYPE_TAG_RE.test(tagContent)) {
          prefillType = tagContent;
          current = null;
        } else {
          appendToCurrent(line);
        }
        continue;
      }
      var labelParts = splitItemLabelLine(line);
      if (labelParts) {
        var canonical = normalizeItemFieldLabel(labelParts.label);
        var value = labelParts.value;
        if (canonical === '名称') {
          if (value) name = value;
          current = null;
          continue;
        }
        if (canonical === '品质') {
          if (value) blocks.quality.push(value);
          current = { kind: 'core', key: 'quality' };
          continue;
        }
        if (canonical === '类型') {
          if (value) blocks.type.push(value);
          current = { kind: 'core', key: 'type' };
          continue;
        }
        if (canonical === '售价') {
          if (value) blocks.price.push(value);
          current = { kind: 'core', key: 'price' };
          continue;
        }
        if (canonical === '数量') {
          if (value) blocks.quantity.push(value);
          current = { kind: 'core', key: 'quantity' };
          continue;
        }
        if (canonical === '简介') {
          if (value) blocks.summary.push(value);
          hasSummary = true;
          current = { kind: 'core', key: 'summary' };
          continue;
        }
        if (canonical === '效果') {
          if (value) blocks.effect.push(value);
          hasExplicitEffect = true;
          current = { kind: 'core', key: 'effect' };
          continue;
        }
        if (canonical === 'PS') {
          if (value) blocks.notes.push(value);
          current = { kind: 'core', key: 'notes' };
          continue;
        }
        var existingField = null;
        for (var f = 0; f < customFields.length; f += 1) {
          if (customFields[f].key === canonical) {
            existingField = customFields[f];
            break;
          }
        }
        if (!existingField) {
          existingField = { key: canonical, lines: [] };
          customFields.push(existingField);
        }
        if (value) existingField.lines.push(value);
        current = { kind: 'field', field: existingField };
        continue;
      }
      appendToCurrent(line);
    }

    if (hasSummary && !hasExplicitEffect && blocks.summary.length) {
      var split = splitImplicitEffect(blocks.summary);
      blocks.summary = split.summary;
      if (split.effect.length) blocks.effect = split.effect;
    }

    var warnings = [];
    if (strayLines.length) {
      var targetKey = blocks.effect.length ? 'effect' : (blocks.summary.length ? 'summary' : 'effect');
      for (var s = 0; s < strayLines.length; s += 1) blocks[targetKey].push(strayLines[s]);
      warnings.push('有未能识别的正文，已暂归入「' + (targetKey === 'effect' ? '效果' : '简介') + '」栏，请核对。');
    }

    var quality = blocks.quality.length ? blocks.quality.join('\n') : prefillQuality;
    var type = blocks.type.length ? blocks.type.join('\n') : prefillType;
    var price = blocks.price.join('\n');
    var summary = blocks.summary.join('\n');
    var effect = blocks.effect.join('\n');
    var notes = blocks.notes.join('\n');
    var quantitySource = blocks.quantity.length ? blocks.quantity[0] : '';
    var quantityInfo = quantitySource ? parseQuantityText(quantitySource) : { quantity: 1, unit: '' };
    if (nonMonetaryHints.length && !notes) notes = nonMonetaryHints.join('\n');

    var rawFields = [];
    for (var cf = 0; cf < customFields.length; cf += 1) {
      var fieldValue = customFields[cf].lines.join('\n');
      if (!fieldValue) continue;
      rawFields.push({ key: customFields[cf].key, value: fieldValue });
    }

    var detected = detectItemFormat(rawText, customFormats);
    var requested = text(formatCode);
    var chosen = requested || detected.code || 'blank';
    var target = findItemFormat(chosen, customFormats);
    var finalCode = 'blank';
    if (target) {
      if (target.code === 'blank') finalCode = 'blank';
      else if (target.builtin) finalCode = target.code;
      else finalCode = target.id || chosen;
    }
    var templateOrder = finalCode === 'blank' ? [] : formatTemplateColumns(target);

    var parsedColumns = [];
    var parsedSeen = {};
    function addParsed(label) {
      var column = normalizeColumnName(label);
      if (!column || parsedSeen[column] === true) return;
      parsedSeen[column] = true;
      parsedColumns.push(column);
    }
    if (quantitySource) addParsed('数量');
    if (quality) addParsed('品质');
    if (type) addParsed('类型');
    if (price) addParsed('售价');
    if (summary) addParsed('简介');
    if (effect) addParsed('效果');
    if (notes) addParsed('PS');
    for (var rf = 0; rf < rawFields.length; rf += 1) addParsed(rawFields[rf].key);

    var activeColumns = [];
    var activeSeen = {};
    function addActive(label) {
      var column = normalizeColumnName(label);
      if (!column || activeSeen[column] === true) return;
      if (parsedSeen[column] !== true) return;
      activeSeen[column] = true;
      activeColumns.push(column);
    }
    for (var t = 0; t < templateOrder.length; t += 1) addActive(templateOrder[t]);
    for (var pc = 0; pc < parsedColumns.length; pc += 1) addActive(parsedColumns[pc]);

    var rawItem = {
      name: name,
      formatCode: finalCode,
      activeColumns: activeColumns,
      quantity: quantityInfo.quantity,
      unit: quantityInfo.unit,
      quality: quality,
      type: type,
      price: price,
      summary: summary,
      effect: effect,
      notes: notes,
      fields: rawFields,
    };
    if (nonMonetaryHints.length) {
      rawItem.priceStatus = 'non_monetary';
      rawItem.priceNote = nonMonetaryHints.join('\n');
    }
    var item = normalizeInventoryItem(rawItem);
    return {
      item: item,
      formatCode: finalCode,
      detected: detected,
      columns: item.activeColumns.slice(),
      warnings: warnings,
    };
  }

  function itemHasAnyContent(item) {
    if (!item || typeof item !== 'object') return false;
    var keys = ['name', 'quality', 'type', 'summary', 'effect', 'notes', 'description'];
    for (var i = 0; i < keys.length; i += 1) {
      if (text(item[keys[i]])) return true;
    }
    var fields = normalizeItemFields(item.fields);
    for (var j = 0; j < fields.length; j += 1) {
      if (fields[j].key || fields[j].value) return true;
    }
    return false;
  }

  function buildItemPreviewText(item) {
    if (!item || typeof item !== 'object') return '';
    var raw = text(item.effect) || text(item.summary) || text(item.description);
    if (!raw) return '';
    var compact = raw.replace(/\s+/g, ' ').trim();
    if (!compact) return '';
    if (compact.length > MAX_PREVIEW_LENGTH) return compact.slice(0, MAX_PREVIEW_LENGTH) + '…';
    return compact;
  }

  function starterItem(name, formatCode, quantity, unit, quality, type, summary, effect) {
    return {
      name: name,
      formatCode: formatCode || 'general',
      quantity: quantity === undefined ? 1 : quantity,
      unit: unit || '',
      quality: quality || '',
      type: type || '',
      summary: summary || '',
      effect: effect || '',
      fields: [],
    };
  }

  var STARTER_GEAR_BY_CLASS = {
    '武者': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 5 选 2：从下列 5 项中选择 2 项。',
      groups: [
        { id: 'wuzhe-1', label: '一把长柄武器或一把大型钝器', items: [
          starterItem('长柄武器 / 大型钝器', 'weapon', 1, '把', '', '武器', '一把长柄武器或一把大型钝器，二选一。', ''),
        ] },
        { id: 'wuzhe-2', label: '一把中型刀剑，以及一套武者服或者一身轻型盔甲', items: [
          starterItem('中型刀剑', 'weapon', 1, '把', '', '武器', '一把中型刀剑。', ''),
          starterItem('武者服 / 轻型盔甲', 'armor', 1, '套', '', '防具', '一套武者服或者一身轻型盔甲，二选一。', ''),
        ] },
        { id: 'wuzhe-3', label: '两把轻小武器和 4 枚飞刀', items: [
          starterItem('轻小武器', 'weapon', 2, '把', '', '武器', '两把轻小武器。', ''),
          starterItem('飞刀', 'weapon', 4, '枚', '', '武器', '4 枚飞刀。', ''),
        ] },
        { id: 'wuzhe-4', label: '6 个七品丹药和一个便携丹炉', items: [
          starterItem('七品丹药', 'consumables', 6, '个', '', '丹药', '6 个七品丹药。', ''),
          starterItem('便携丹炉', 'general', 1, '个', '', '工具', '一个便携丹炉。', ''),
        ] },
        { id: 'wuzhe-5', label: '两本通用武技的秘籍', items: [
          starterItem('通用武技秘籍', 'general', 2, '本', '', '秘籍', '两本通用武技的秘籍。', ''),
        ] },
      ],
    },
    '魔法师': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 6 选 2：从下列 6 项中选择 2 项。',
      groups: [
        { id: 'mofa-1', label: '一根短魔杖或者一根长柄法杖', items: [
          starterItem('短魔杖 / 长柄法杖', 'weapon', 1, '根', '', '魔杖/法杖', '一根短魔杖或者一根长柄法杖，二选一。', ''),
        ] },
        { id: 'mofa-2', label: '一件法袍或其他风格的魔法师衣装', items: [
          starterItem('法袍 / 魔法师衣装', 'armor', 1, '件', '', '魔法师衣装', '一件法袍或其他风格的魔法师衣装。', ''),
        ] },
        { id: 'mofa-3', label: '两个标志物', items: [
          starterItem('标志物', 'spell-focus', 2, '个', '', '标志物', '两个标志物。', ''),
        ] },
        { id: 'mofa-4', label: '两个可供学习的魔法咒语', items: [
          starterItem('可学习的魔法咒语', 'general', 2, '个', '', '魔法咒语', '两个可供学习的魔法咒语。', ''),
        ] },
        { id: 'mofa-5', label: '一个可以直接投入使用的消耗性魔法道具', items: [
          starterItem('消耗性魔法道具', 'consumables', 1, '个', '', '魔法道具', '一个可以直接投入使用的消耗性魔法道具。', ''),
        ] },
        { id: 'mofa-6', label: '3 瓶四级魔药', items: [
          starterItem('四级魔药', 'consumables', 3, '瓶', '', '魔药', '3 瓶四级魔药。', ''),
        ] },
      ],
    },
    '科技战士': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 6 选 2：从下列 6 项中选择 2 项。',
      groups: [
        { id: 'keji-1', label: '一把实弹手枪或者一把微型能量武器', items: [
          starterItem('实弹手枪 / 微型能量武器', 'firearms', 1, '把', '', '枪械', '一把实弹手枪或者一把微型能量武器，二选一。', ''),
        ] },
        { id: 'keji-2', label: '一件研究员制服或一件高分子战衣', items: [
          starterItem('研究员制服 / 高分子战衣', 'armor', 1, '件', '', '服装/护甲', '一件研究员制服或一件高分子战衣。', ''),
        ] },
        { id: 'keji-3', label: '两个功能性科技器材', items: [
          starterItem('功能性科技器材', 'general', 2, '个', '', '科技器材', '两个功能性科技器材。', ''),
        ] },
        { id: 'keji-4', label: '4 瓶五级生化制剂', items: [
          starterItem('五级生化制剂', 'consumables', 4, '瓶', '', '生化制剂', '4 瓶五级生化制剂。', ''),
        ] },
        { id: 'keji-5', label: '一台绿色品质的个人终端', items: [
          starterItem('个人终端', 'general', 1, '台', '绿色', '个人终端', '一台绿色品质的个人终端。', ''),
        ] },
        { id: 'keji-6', label: '一个空间压缩技术手提箱', items: [
          starterItem('空间压缩技术手提箱', 'general', 1, '个', '', '手提箱', '一个空间压缩技术手提箱。', ''),
        ] },
      ],
    },
    '异能者': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 5 选 2：从下列 5 项中选择 2 项。',
      groups: [
        { id: 'yineng-1', label: '一把念力飞剑或一面念力护盾', items: [
          starterItem('念力飞剑 / 念力护盾', 'general', 1, '件', '', '念力装备', '一把念力飞剑或一面念力护盾，二选一。', ''),
        ] },
        { id: 'yineng-2', label: '一把念动锤', items: [
          starterItem('念动锤', 'weapon', 1, '把', '', '武器', '一把念动锤。', ''),
        ] },
        { id: 'yineng-3', label: '一件被视为与自身同化的衣物（不会被自己的异能破坏）', items: [
          starterItem('同化衣物', 'armor', 1, '件', '', '衣物', '一件被视为与自身同化的衣物，不会被自己的异能破坏。', ''),
        ] },
        { id: 'yineng-4', label: '6 张七品符箓或三级异能刻印（可混选）和一支符笔', items: [
          starterItem('七品符箓 / 三级异能刻印', 'consumables', 6, '张', '', '符箓/刻印', '6 张七品符箓或三级异能刻印，可混选。', ''),
          starterItem('符笔', 'general', 1, '支', '', '绘制工具', '一支符笔。', ''),
        ] },
        { id: 'yineng-5', label: '两本通用灵术的卷轴', items: [
          starterItem('通用灵术卷轴', 'general', 2, '本', '', '卷轴', '两本通用灵术的卷轴。', ''),
        ] },
      ],
    },
    '契约人': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 6 选 2：从下列 6 项中选择 2 项。',
      groups: [
        { id: 'qiyue-1', label: '一只等级 1 的生物伙伴', items: [
          starterItem('等级 1 生物伙伴', 'general', 1, '只', '', '生物伙伴', '一只等级 1 的生物伙伴。', ''),
        ] },
        { id: 'qiyue-2', label: '一把契约武器', items: [
          starterItem('契约武器', 'weapon', 1, '把', '', '武器', '一把契约武器。', ''),
        ] },
        { id: 'qiyue-3', label: '一件迅速换装道具', items: [
          starterItem('迅速换装道具', 'general', 1, '件', '', '道具', '一件迅速换装道具。', ''),
        ] },
        { id: 'qiyue-4', label: '一份幻兽培养灵草', items: [
          starterItem('幻兽培养灵草', 'consumables', 1, '份', '', '灵草', '一份幻兽培养灵草。', ''),
        ] },
        { id: 'qiyue-5', label: '一张「充应神符」', items: [
          starterItem('充应神符', 'general', 1, '张', '', '符箓', '一张「充应神符」。', ''),
        ] },
        { id: 'qiyue-6', label: '3 个五级的临时契约文书', items: [
          starterItem('五级临时契约文书', 'general', 3, '个', '', '契约文书', '3 个五级的临时契约文书。', ''),
        ] },
      ],
    },
    '秘器师': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 6 选 2：从下列 6 项中选择 2 项。',
      groups: [
        { id: 'miqi-1', label: '一把灵性器物', items: [
          starterItem('灵性器物', 'general', 1, '把', '', '灵性器物', '一把灵性器物。', ''),
        ] },
        { id: 'miqi-2', label: '一件和你有过 5 年以上接触的随身物品', items: [
          starterItem('随身物品（5 年以上接触）', 'general', 1, '件', '', '随身物品', '一件和你有过 5 年以上接触的随身物品。', ''),
        ] },
        { id: 'miqi-3', label: '一组锻造或其他工匠类工具', items: [
          starterItem('锻造/工匠类工具', 'general', 1, '组', '', '工具', '一组锻造或其他工匠类工具。', ''),
        ] },
        { id: 'miqi-4', label: '一份灵性培养材料', items: [
          starterItem('灵性培养材料', 'general', 1, '份', '', '培养材料', '一份灵性培养材料。', ''),
        ] },
        { id: 'miqi-5', label: '两个功能性法宝', items: [
          starterItem('功能性法宝', 'general', 2, '个', '', '法宝', '两个功能性法宝。', ''),
        ] },
        { id: 'miqi-6', label: '3 个不同特性的绿色品质碎灵', items: [
          starterItem('绿色品质碎灵', 'general', 3, '个', '绿色', '碎灵', '3 个不同特性的绿色品质碎灵。', ''),
        ] },
      ],
    },
    '传承人': {
      pickCount: 2,
      pickMode: 'choose',
      ruleText: '初始物品 4 选 2：从下列 4 项中选择 2 项。',
      groups: [
        { id: 'chuancheng-1', label: '一件消耗品型的绿色品质临时血统道具', items: [
          starterItem('绿色品质临时血统道具', 'consumables', 1, '件', '绿色', '血统道具', '一件消耗品型的绿色品质临时血统道具。', ''),
        ] },
        { id: 'chuancheng-2', label: '3 瓶血统稳定剂', items: [
          starterItem('血统稳定剂', 'consumables', 3, '瓶', '', '药剂', '3 瓶血统稳定剂。', ''),
        ] },
        { id: 'chuancheng-3', label: '[拟人伪装] 一套', items: [
          starterItem('拟人伪装', 'general', 1, '套', '', '伪装道具', '[拟人伪装] 一套。', ''),
        ] },
        { id: 'chuancheng-4', label: '一把异族武器', items: [
          starterItem('异族武器', 'weapon', 1, '把', '', '武器', '一把异族武器。', ''),
        ] },
      ],
    },
    '超级使用者': {
      pickCount: 6,
      pickMode: 'all',
      ruleText: '初始物品 6 项全拿：从武者、魔法师、科技战士、异能者、契约人、秘器师各选 1 项。',
      fromClasses: ['武者', '魔法师', '科技战士', '异能者', '契约人', '秘器师'],
      groups: [
        { id: 'chaoji-1', label: '武者初始物品（任选 1 项）', items: [] },
        { id: 'chaoji-2', label: '魔法师初始物品（任选 1 项）', items: [] },
        { id: 'chaoji-3', label: '科技战士初始物品（任选 1 项）', items: [] },
        { id: 'chaoji-4', label: '异能者初始物品（任选 1 项）', items: [] },
        { id: 'chaoji-5', label: '契约人初始物品（任选 1 项）', items: [] },
        { id: 'chaoji-6', label: '秘器师初始物品（任选 1 项）', items: [] },
      ],
    },
  };

  var ORIGIN_TRAIT_STARTER_GEAR = {
    '一器傍身': {
      name: '一器傍身',
      origin: '江湖',
      summary: '初始携带一把武器',
      items: [
        starterItem('武器', 'weapon', 1, '把', '', '武器', '初始携带一把武器。', ''),
      ],
    },
    '师门传承': {
      name: '师门传承',
      origin: '江湖',
      summary: '对应武功秘籍',
      items: [
        starterItem('武功秘籍', 'general', 1, '本', '', '秘籍', '初始获得与师门传承对应的武功秘籍。', ''),
      ],
    },
    '战斗训练': {
      name: '战斗训练',
      origin: '异界',
      summary: '可携带两种武器',
      items: [
        starterItem('武器（其一）', 'weapon', 1, '把', '', '武器', '可携带两种武器之一。', ''),
        starterItem('武器（其二）', 'weapon', 1, '把', '', '武器', '可携带两种武器之一。', ''),
      ],
    },
    '魔怪图鉴': {
      name: '魔怪图鉴',
      origin: '异界',
      summary: '初始获得一本「魔物图鉴」',
      items: [
        starterItem('魔物图鉴', 'general', 1, '本', '', '图鉴', '初始获得一本「魔物图鉴」。', ''),
      ],
    },
    '有备无患': {
      name: '有备无患',
      origin: '异界',
      summary: '冒险行囊：3 瓶治疗药水、1 份解毒剂、1 盏提灯、1 卷绷带；并按身份附带（平民：采集工具；冒险者：烟幕弹；贵族：魔法卷轴）。',
      items: [
        starterItem('治疗药水', 'consumables', 3, '瓶', '', '药水', '冒险行囊：3 瓶治疗药水。', ''),
        starterItem('解毒剂', 'consumables', 1, '份', '', '药剂', '冒险行囊：1 份解毒剂。', ''),
        starterItem('提灯', 'general', 1, '盏', '', '照明工具', '冒险行囊：1 盏提灯。', ''),
        starterItem('绷带', 'consumables', 1, '卷', '', '医疗用品', '冒险行囊：1 卷绷带。', ''),
      ],
      byIdentity: {
        '平民': [
          starterItem('采集工具', 'general', 1, '套', '', '工具', '有备无患 · 平民身份附带采集工具。', ''),
        ],
        '冒险者': [
          starterItem('烟幕弹', 'consumables', 1, '枚', '', '战术道具', '有备无患 · 冒险者身份附带烟幕弹。', ''),
        ],
        '贵族': [
          starterItem('魔法卷轴', 'consumables', 1, '卷', '', '魔法道具', '有备无患 · 贵族身份附带魔法卷轴。', ''),
        ],
      },
    },
    '一技之长': {
      name: '一技之长',
      origin: '殊途',
      summary: '基于选择增加一件对应随身物品',
      items: [
        starterItem('对应随身物品', 'general', 1, '件', '', '随身物品', '根据「一技之长」的选择增加一件对应的随身物品。', ''),
      ],
    },
    '智能助手': {
      name: '智能助手',
      origin: '星海',
      summary: '初始携带一个智能机械助手（体积不超过一立方分米）',
      items: [
        starterItem('智能机械助手', 'general', 1, '个', '', '机械助手', '初始携带一个智能机械助手，体积不超过一立方分米。', ''),
      ],
    },
    '这个好使': {
      name: '这个好使',
      origin: '战维',
      summary: '开局额外携带所选时代两种武器各一份',
      items: [
        starterItem('所选时代的武器', 'weapon', 2, '把', '', '武器', '开局额外携带所选时代两种武器各一份。', ''),
      ],
    },
  };

  var GENERAL_STARTER_GEAR_NOTE = '无特殊作用的随身生活用品与替换衣物可自由携带。';

  function getStarterGearGuide(character) {
    var source = character && typeof character === 'object' ? character : {};
    var profile = source.profile && typeof source.profile === 'object' ? source.profile : {};
    var cls = text(profile.cls);
    var classGuide = cls && Object.prototype.hasOwnProperty.call(STARTER_GEAR_BY_CLASS, cls) ? STARTER_GEAR_BY_CLASS[cls] : null;
    var originTraitItems = [];
    var seen = {};
    var traits = Array.isArray(source.customTraits) ? source.customTraits : [];
    for (var i = 0; i < traits.length; i += 1) {
      var trait = traits[i];
      var traitName = typeof trait === 'string' ? text(trait) : (trait && typeof trait === 'object' ? text(trait.name) : '');
      if (!traitName) continue;
      var keys = Object.keys(ORIGIN_TRAIT_STARTER_GEAR);
      for (var k = 0; k < keys.length; k += 1) {
        var key = keys[k];
        if (seen[key] === true) continue;
        if (traitName.indexOf(key) < 0) continue;
        seen[key] = true;
        originTraitItems.push(ORIGIN_TRAIT_STARTER_GEAR[key]);
      }
    }
    return {
      cls: cls,
      classGuide: classGuide,
      originTraitItems: originTraitItems,
      generalNote: GENERAL_STARTER_GEAR_NOTE,
    };
  }

  function defaultStarterGear() {
    return { claimedIds: [], dismissed: false };
  }

  function normalizeStarterGear(raw) {
    var source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var claimedIds = [];
    var seen = {};
    var list = Array.isArray(source.claimedIds) ? source.claimedIds : [];
    for (var i = 0; i < list.length; i += 1) {
      var id = text(list[i]);
      if (!id || seen[id] === true) continue;
      seen[id] = true;
      claimedIds.push(id);
    }
    return { claimedIds: claimedIds, dismissed: Boolean(source.dismissed) };
  }

  function defaultClassGear() {
    return {
      terminal: { name: '', quality: '', summary: '', features: '', notes: '', accessories: [] },
      soulVessel: { name: '', quality: '', prototype: '', form: '', durability: '', effect: '', ruleAbility: '', notes: '', fields: [] },
      spiritCylinder: { name: '', quality: '', currentFragments: 0, notes: '' },
      powerArmor: { name: '', quality: '', prototype: '', armorBonus: '', boostedSkills: '', appearance: '', notes: '', fields: [] },
    };
  }

  function normalizeAccessory(raw, idFactory) {
    var source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var accessory = {
      id: isSafeId(source.id) ? source.id : callIdFactory(idFactory, 'accessory'),
      name: text(source.name),
      quality: text(source.quality),
      type: text(source.type),
      effect: text(source.effect),
      equipped: Boolean(source.equipped),
      notes: text(source.notes),
    };
    var linkageTargets = text(source.linkageTargets).slice(0, 300).trim();
    if (linkageTargets) accessory.linkageTargets = linkageTargets;
    return accessory;
  }

  function normalizeClassGear(raw, idFactory) {
    var source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var terminalSource = source.terminal && typeof source.terminal === 'object' && !Array.isArray(source.terminal) ? source.terminal : {};
    var soulSource = source.soulVessel && typeof source.soulVessel === 'object' && !Array.isArray(source.soulVessel) ? source.soulVessel : {};
    var cylinderSource = source.spiritCylinder && typeof source.spiritCylinder === 'object' && !Array.isArray(source.spiritCylinder) ? source.spiritCylinder : {};
    var armorSource = source.powerArmor && typeof source.powerArmor === 'object' && !Array.isArray(source.powerArmor) ? source.powerArmor : {};
    var accessories = [];
    if (Array.isArray(terminalSource.accessories)) {
      for (var i = 0; i < terminalSource.accessories.length; i += 1) {
        var accessory = terminalSource.accessories[i];
        if (!accessory || typeof accessory !== 'object') continue;
        accessories.push(normalizeAccessory(accessory, idFactory));
      }
    }
    var currentFragments = 0;
    if (typeof cylinderSource.currentFragments === 'number' && Number.isFinite(cylinderSource.currentFragments)) {
      currentFragments = Math.max(0, cylinderSource.currentFragments);
    } else {
      var fragmentText = text(cylinderSource.currentFragments);
      if (fragmentText !== '') {
        var fragmentNumber = Number(fragmentText);
        if (Number.isFinite(fragmentNumber)) currentFragments = Math.max(0, fragmentNumber);
      }
    }
    var terminal = {
        name: text(terminalSource.name),
        quality: text(terminalSource.quality),
        summary: text(terminalSource.summary),
        features: joinedText(terminalSource.features),
        notes: text(terminalSource.notes),
        accessories: accessories,
      };
    var soulVessel = {
        name: text(soulSource.name),
        quality: text(soulSource.quality),
        prototype: text(soulSource.prototype),
        form: text(soulSource.form),
        durability: text(soulSource.durability),
        effect: text(soulSource.effect),
        ruleAbility: text(soulSource.ruleAbility),
        notes: text(soulSource.notes),
        fields: normalizeItemFields(soulSource.fields),
      };
    var spiritCylinder = {
        name: text(cylinderSource.name),
        quality: text(cylinderSource.quality),
        currentFragments: currentFragments,
        notes: text(cylinderSource.notes),
      };
    var powerArmor = {
        name: text(armorSource.name),
        quality: text(armorSource.quality),
        prototype: text(armorSource.prototype),
        armorBonus: text(armorSource.armorBonus),
        boostedSkills: joinedText(armorSource.boostedSkills),
        appearance: text(armorSource.appearance),
        notes: text(armorSource.notes),
        fields: normalizeItemFields(armorSource.fields),
      };
    [
      [terminal, terminalSource],
      [soulVessel, soulSource],
      [spiritCylinder, cylinderSource],
      [powerArmor, armorSource],
    ].forEach(function (pair) {
      var linkageTargets = text(pair[1] && pair[1].linkageTargets).slice(0, 300).trim();
      if (linkageTargets) pair[0].linkageTargets = linkageTargets;
    });
    return {
      terminal: terminal,
      soulVessel: soulVessel,
      spiritCylinder: spiritCylinder,
      powerArmor: powerArmor,
    };
  }

  return {
    BUILTIN_ITEM_FORMATS: BUILTIN_ITEM_FORMATS,
    BLANK_ITEM_FORMAT: BLANK_ITEM_FORMAT,
    CORE_COLUMN_META: CORE_COLUMN_META,
    QUICK_COLUMN_SUGGESTIONS: QUICK_COLUMN_SUGGESTIONS,
    QUALITY_TIERS: QUALITY_TIERS,
    qualityTone: qualityTone,
    normalizeCustomItemFormat: normalizeCustomItemFormat,
    allItemFormats: allItemFormats,
    findItemFormat: findItemFormat,
    normalizeItemFields: normalizeItemFields,
    normalizeInventoryItem: normalizeInventoryItem,
    resolveItemColumns: resolveItemColumns,
    createBlankInventoryItem: createBlankInventoryItem,
    detectItemFormat: detectItemFormat,
    parseItemText: parseItemText,
    structuredFromOfficialEntry: structuredFromOfficialEntry,
    syncItemFieldsForFormat: syncItemFieldsForFormat,
    itemHasAnyContent: itemHasAnyContent,
    buildItemPreviewText: buildItemPreviewText,
    STARTER_GEAR_BY_CLASS: STARTER_GEAR_BY_CLASS,
    ORIGIN_TRAIT_STARTER_GEAR: ORIGIN_TRAIT_STARTER_GEAR,
    GENERAL_STARTER_GEAR_NOTE: GENERAL_STARTER_GEAR_NOTE,
    getStarterGearGuide: getStarterGearGuide,
    normalizeStarterGear: normalizeStarterGear,
    normalizeClassGear: normalizeClassGear,
    defaultClassGear: defaultClassGear,
    defaultStarterGear: defaultStarterGear,
  };
});
