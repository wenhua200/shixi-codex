/* Shared pure helpers for skill original-text parsing and effect recognition.
 * Pure functions used by the browser card, the Node backend and the tests:
 *   - detect which profession a pasted skill text belongs to;
 *   - parse a pasted skill text into that profession's canonical columns;
 *   - find the card values a skill mentions, turn common arithmetic phrases into
 *     formulas and recognise "raise my own attribute" effects;
 *   - merge automatic rows with the player's saved edits and collect the bonuses
 *     that feed character derivation.
 * No network and no eval: arithmetic is evaluated by formula-tools.js; dice
 * formulas are parsed and evaluated by dice-formula-tools.js.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.SHIXI_SKILL_TOOLS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function formulaTools() {
    if (root && root.SHIXI_FORMULA) return root.SHIXI_FORMULA;
    if (typeof require === 'function') {
      try { return require('./formula-tools.js'); } catch (error) { return null; }
    }
    return null;
  }

  function diceTools() {
    if (root && root.SHIXI_DICE_TOOLS) return root.SHIXI_DICE_TOOLS;
    if (typeof require === 'function') {
      try { return require('./dice-formula-tools.js'); } catch (error) { return null; }
    }
    return null;
  }

  // ------------------------------------------------------------------------
  // Profession layouts. Mirrors src/skill-schema.json; callers may pass the live schema.
  // ------------------------------------------------------------------------
  var DEFAULT_PROFESSIONS = [
    { code: 'wuzhe', name: '武者', skillType: '武技', fields: [
      { key: '特征', label: '特征', role: 'tags' }, { key: '描述', label: '描述', role: 'description' },
      { key: '需求', label: '需求', role: 'meta' }, { key: '被动效果', label: '被动效果', role: 'effect' },
      { key: '主动效果', label: '主动效果', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' },
    ] },
    { code: 'keji', name: '科技战士', skillType: '预存序列', fields: [
      { key: '等级', label: '等级', role: 'meta' }, { key: '自身需求', label: '自身需求', role: 'meta' },
      { key: '设备需求', label: '设备需求', role: 'meta' }, { key: '效果', label: '效果', role: 'effect' },
      { key: 'ps', label: 'ps', role: 'notes' },
    ] },
    { code: 'qiyue', name: '契约人', skillType: '契约书', fields: [
      { key: '代偿', label: '代偿', role: 'meta' }, { key: '约束', label: '约束', role: 'meta' },
      { key: '描述', label: '描述', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' },
    ] },
    { code: 'mofa', name: '魔法师', skillType: '魔法', fields: [
      { key: '特征', label: '特征', role: 'tags' }, { key: '施法时间', label: '施法时间', role: 'meta' },
      { key: '施法距离', label: '施法距离', role: 'meta' }, { key: '其他条件', label: '其他条件', role: 'meta' },
      { key: '释放难度', label: '释放难度', role: 'meta' }, { key: '持续时间', label: '持续时间', role: 'meta' },
      { key: '效果', label: '效果', role: 'effect' }, { key: '相关法术&备注', label: '相关法术&备注', role: 'notes' },
    ] },
    { code: 'yineng', name: '异能者', skillType: '灵术', fields: [
      { key: '特征', label: '特征', role: 'tags' }, { key: '学习条件', label: '学习条件', role: 'meta' },
      { key: '学派', label: '学派', role: 'meta' }, { key: '被动效果', label: '被动效果', role: 'effect' },
      { key: '主动效果', label: '主动效果', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' },
    ] },
    { code: 'miqi', name: '秘器师', skillType: '魂技', fields: [
      { key: '品质', label: '品质', role: 'badge' }, { key: '特征', label: '特征', role: 'tags' },
      { key: '来源', label: '来源', role: 'meta' }, { key: '铸造魂力', label: '铸造魂力', role: 'meta' },
      { key: '消耗', label: '消耗', role: 'meta' }, { key: '冷却', label: '冷却', role: 'meta' },
      { key: '效果', label: '效果', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' },
    ] },
  ];

  var NOTE_LABELS = ['ps', 'PS', 'Ps', '备注', '附注'];
  function withNotes(map, notesKey) {
    NOTE_LABELS.forEach(function (label) { map[label] = notesKey; });
    return map;
  }

  // Per-profession parsing rules: which original labels fill which column, where the
  // preamble tag line / unlabelled description go, and which meta columns may wrap.
  var PARSE_CONFIG = {
    wuzhe: {
      labels: withNotes({ '特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征', '学习条件': '需求', '需求': '需求', '使用条件': '需求', '被动效果': '被动效果', '被动': '被动效果', '主动效果': '主动效果', '主动': '主动效果', '效果': '主动效果' }, 'ps'),
      tags: '特征', description: '描述', body: '主动效果', multiline: { '需求': true }, numbered: '主动效果',
      missing: [['主动效果', '未识别到主动效果或效果正文，请确认粘贴的内容。']],
    },
    keji: {
      labels: withNotes({ '等级': '等级', '自身需求': '自身需求', '设备需求': '设备需求', '效果': '效果' }, 'ps'),
      tags: null, description: null, body: '效果', multiline: {}, levelLine: '等级',
      missing: [['效果', '未识别到效果正文，请确认粘贴的内容。']],
    },
    qiyue: {
      labels: withNotes({ '代偿': '代偿', '约束': '约束', '效果': '描述', '描述': '描述' }, 'ps'),
      tags: null, description: null, body: '描述', multiline: { '约束': true },
      missing: [['描述', '未识别到效果正文，请确认粘贴的内容。']],
    },
    mofa: {
      labels: withNotes({
        '特征': '特征', '法术特征': '特征', '魔法特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征',
        '施法时间': '施法时间', '施法距离': '施法距离', '其他条件': '其他条件', '前提条件': '其他条件',
        '释放难度': '释放难度', '施法难度': '释放难度', '施放难度': '释放难度', '持续时间': '持续时间', '效果': '效果',
        '相关法术': '相关法术&备注', '相关法术&备注': '相关法术&备注', '相关法术＆备注': '相关法术&备注', '相关法术与备注': '相关法术&备注',
      }, '相关法术&备注'),
      tags: '特征', description: null, body: '效果', multiline: { '其他条件': true },
      missing: [['释放难度', '未识别到释放难度（兼容原文的「施法难度 / 施放难度」）。'], ['效果', '未识别到效果正文，请确认粘贴的内容。']],
    },
    yineng: {
      labels: withNotes({ '特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征', '学习条件': '学习条件', '学派': '学派', '被动效果': '被动效果', '被动': '被动效果', '主动效果': '主动效果', '主动': '主动效果', '效果': '主动效果' }, 'ps'),
      tags: '特征', description: null, body: '主动效果', multiline: { '学习条件': true }, school: '学派',
      missing: [['主动效果', '未识别到主动效果，请确认粘贴的内容。']],
    },
    miqi: {
      labels: withNotes({ '品质': '品质', '特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征', '来源': '来源', '铸造魂力': '铸造魂力', '消耗': '消耗', '冷却': '冷却', '效果': '效果' }, 'ps'),
      derived: { '铸造生命': { key: '铸造魂力', prefix: '生命：' } },
      tags: '特征', description: null, body: '效果', multiline: {},
      missing: [['效果', '未识别到效果正文，请确认粘贴的内容。']],
    },
  };

  var LEVEL_LINE_RE = /^(?:lv|Lv|LV)\s*\d+(?:\.\d+)?$/;
  var SCHOOL_LINE_RE = /^[「『【〖\[][^」』】〗\]]{1,12}灵术[」』】〗\]]$/;
  var NUMBERED_EFFECT_RE = /^效果\s*\d+\s*[:：]/;
  var NAME_LINE_RE = /^[【〖\[《][^：:】〗\]》]{1,40}[】〗\]》]$/;
  var SHORT_LABEL_RE = /^[\u4e00-\u9fa5A-Za-z]{2,6}\s*[：:]/;
  var BODY_ROLES = { effect: true, notes: true, description: true };

  // ------------------------------------------------------------------------
  // Small text helpers
  // ------------------------------------------------------------------------
  function cleanLine(line) {
    return String(line == null ? '' : line).replace(/\r/g, '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  }

  function bareLabel(label) {
    return String(label || '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
      .replace(/^[〖【\[〔（(「『]+/, '').replace(/[〗】\]〕）)」』]+$/, '').trim();
  }

  function stripOuterBrackets(text) {
    var value = cleanLine(text);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']'], ['《', '》']];
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < pairs.length; i += 1) {
        var open = pairs[i][0];
        var close = pairs[i][1];
        if (value.length > 2 && value.charAt(0) === open && value.charAt(value.length - 1) === close) {
          value = value.slice(1, -1).trim();
          changed = true;
        }
      }
    }
    return value;
  }

  function escapeRe(text) {
    return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function alternation(patterns) {
    return patterns.map(escapeRe).join('|');
  }

  function professionOf(schema, code) {
    var list = Array.isArray(schema) && schema.length ? schema : DEFAULT_PROFESSIONS;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].code === code) return list[i];
    }
    return null;
  }

  function emptySkillFields(code, schema) {
    var profession = professionOf(schema, code);
    var fields = {};
    if (profession) profession.fields.forEach(function (field) { fields[field.key] = ''; });
    return fields;
  }

  function splitWithSpans(text, re) {
    var out = [];
    var pattern = new RegExp(re.source, re.flags.indexOf('g') >= 0 ? re.flags : re.flags + 'g');
    var last = 0;
    var m;
    while ((m = pattern.exec(text))) {
      if (m.index > last) out.push({ text: text.slice(last, m.index), start: last });
      last = m.index + m[0].length;
      if (!m[0].length) pattern.lastIndex += 1;
    }
    if (last < text.length) out.push({ text: text.slice(last), start: last });
    return out;
  }

  function overlaps(list, start, end) {
    for (var i = 0; i < list.length; i += 1) {
      if (start < list[i].end && end > list[i].start) return true;
    }
    return false;
  }

  // ------------------------------------------------------------------------
  // Original-text parsing
  // ------------------------------------------------------------------------
  function lookupLabel(config, label) {
    if (config.labels[label]) return { key: config.labels[label], prefix: '' };
    var derived = config.derived && config.derived[label];
    if (derived) return { key: derived.key, prefix: derived.prefix || '' };
    return null;
  }

  function parseFieldLine(line, config, roleOf) {
    var text = cleanLine(line);
    if (!text) return null;
    if (config.levelLine && LEVEL_LINE_RE.test(text)) return { key: config.levelLine, rest: text };
    if (config.school && SCHOOL_LINE_RE.test(text)) return { key: config.school, rest: text.replace(/^[「『【〖\[]|[」』】〗\]]$/g, '').trim() };
    if (config.numbered && NUMBERED_EFFECT_RE.test(text)) return { key: config.numbered, rest: text, verbatim: true };
    var bracketed = text.match(/^[〖【\[〔（(「『]([^〗】\]〕）)」』]+)[〗】\]〕）)」』]\s*[:：]?\s*([\s\S]*)$/);
    if (bracketed) {
      var inner = bracketed[1].trim();
      var outer = cleanLine(bracketed[2] || '');
      var pair = inner.match(/^([^：:]{1,18}?)\s*[:：]\s*([\s\S]*)$/);
      if (pair) {
        var hit = lookupLabel(config, bareLabel(pair[1]));
        if (hit) {
          var rest = pair[2].trim();
          if (outer) rest = rest ? rest + '\n' + outer : outer;
          return { key: hit.key, rest: hit.prefix + rest };
        }
      } else {
        var hit2 = lookupLabel(config, bareLabel(inner));
        if (hit2) return { key: hit2.key, rest: hit2.prefix + outer };
      }
      // A bracketed line that is not a known label is ordinary body text.
      return null;
    }
    var plain = text.match(/^([^：:]{1,18}?)\s*[:：]\s*([\s\S]*)$/);
    if (plain) {
      var hit3 = lookupLabel(config, bareLabel(plain[1]));
      if (hit3) return { key: hit3.key, rest: hit3.prefix + cleanLine(plain[2] || '') };
      return null;
    }
    var standalone = bareLabel(text);
    var hit4 = lookupLabel(config, standalone);
    if (hit4 && BODY_ROLES[roleOf[hit4.key]]) return { key: hit4.key, rest: hit4.prefix };
    return null;
  }

  function isFieldLine(line, config, roleOf) {
    return Boolean(line) && Boolean(parseFieldLine(line, config, roleOf));
  }

  function stripTagParens(text) {
    return String(text || '').replace(/(?:（[^（）]{1,12}）|\([^()]{1,12}\))/g, '');
  }

  function unwrapOuterTagParens(text) {
    var value = cleanLine(text).replace(/[。．.]\s*$/, '');
    if (value.length > 2 && ((value.charAt(0) === '（' && value.charAt(value.length - 1) === '）') || (value.charAt(0) === '(' && value.charAt(value.length - 1) === ')'))) {
      var inner = value.slice(1, -1).trim();
      if (/[、,，;；·\s]/.test(inner)) return inner;
    }
    return value;
  }

  function looksLikeTagLine(line) {
    var text = unwrapOuterTagParens(line);
    if (!text || text.length > 60) return false;
    var stripped = stripTagParens(text);
    if (!stripped || /[：:。！？!?；;]/.test(stripped)) return false;
    var hasDelim = /[、,，·]/.test(text);
    var parts = (hasDelim ? text.split(/[、,，·]+/) : text.split(/\s+/)).map(function (part) { return part.trim(); }).filter(Boolean);
    if (parts.length < 2) return false;
    var maxCore = hasDelim && /[、·]/.test(text) ? 10 : 8;
    return parts.every(function (part) {
      var core = stripTagParens(part).trim();
      return core.length >= 1 && core.length <= maxCore && part.length <= 16;
    });
  }

  function isShortTagLine(line) {
    var text = cleanLine(line).replace(/[。．.]\s*$/, '');
    var stripped = stripTagParens(text).trim();
    return Boolean(stripped) && stripped.length <= 10 && text.length <= 16 && !/[。！？!?；;：:、,，]/.test(stripped);
  }

  function normalizeTagLines(lines) {
    var tags = [];
    lines.forEach(function (line) {
      var text = unwrapOuterTagParens(line);
      var splitter = /[、,，;；·]/.test(text) ? /[、,，;；·]+/ : /\s+/;
      text.split(splitter).forEach(function (part) {
        var tag = part.trim();
        if (tag && tags.indexOf(tag) < 0) tags.push(tag);
      });
    });
    return tags.join('、');
  }

  /** Split the unlabelled head of a paste into a name, leading tag lines and the remaining prose. */
  function classifyPreamble(pre) {
    var out = { name: '', tagLines: [], rest: [] };
    if (!pre.length) return out;
    var first = pre[0];
    var bracketed = NAME_LINE_RE.test(first) && first.length <= 60;
    var plainName = !/[、,，]/.test(first) && !/[。！？!?]/.test(first) && first.length <= 80;
    if (bracketed || (plainName && (pre.length >= 2 || first.length <= 24))) out.name = stripOuterBrackets(first);
    var tail = out.name ? pre.slice(1) : pre;
    for (var i = 0; i < tail.length; i += 1) {
      var line = tail[i];
      var isTag = i === 0 ? (looksLikeTagLine(line) || isShortTagLine(line)) : looksLikeTagLine(line);
      if (isTag) out.tagLines.push(line); else out.rest.push(line);
    }
    return out;
  }

  function findSecondSkillStart(lines, from, config, roleOf) {
    for (var i = Math.max(1, from); i < lines.length; i += 1) {
      // A line that opens a column itself (e.g. a [学派] line) is never a second skill.
      if (!NAME_LINE_RE.test(lines[i]) || isFieldLine(lines[i], config, roleOf)) continue;
      var seen = 0;
      for (var k = i + 1; k < lines.length && seen < 3; k += 1) {
        if (!lines[k]) continue;
        seen += 1;
        if (isFieldLine(lines[k], config, roleOf)) return i;
      }
    }
    return -1;
  }

  /**
   * Parse one pasted skill original into the canonical columns of one profession.
   * Returns the fields defined by the schema, the detected name and warnings only;
   * unrecognised labelled lines are never dropped, they stay in the body text.
   */
  function parseSkillText(raw, code, schema) {
    var source = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var profession = professionOf(schema, code);
    var config = PARSE_CONFIG[code] || null;
    var fields = emptySkillFields(code, schema);
    var warnings = [];
    if (!profession || !config) {
      warnings.push('未知的技能职业，无法解析。');
      return { professionCode: code || '', name: '', fields: fields, warnings: warnings, raw: source };
    }
    var roleOf = {};
    profession.fields.forEach(function (field) { roleOf[field.key] = field.role; });
    function has(key) { return Object.prototype.hasOwnProperty.call(fields, key); }
    // Only aliases that point at a column this profession actually has may open a section.
    config = {
      labels: Object.keys(config.labels).filter(function (label) { return has(config.labels[label]); }).reduce(function (acc, label) { acc[label] = config.labels[label]; return acc; }, {}),
      derived: config.derived, tags: config.tags, description: config.description, body: config.body, multiline: config.multiline || {},
      numbered: config.numbered, levelLine: config.levelLine, school: config.school, missing: config.missing,
    };
    var bodyKey = has(config.body) ? config.body : (profession.fields.filter(function (f) { return f.role === 'effect'; })[0] || profession.fields[profession.fields.length - 1]).key;
    var restKey = config.description && has(config.description) ? config.description : bodyKey;
    var tagsKey = config.tags && has(config.tags) ? config.tags : null;

    var lines = source.split('\n').map(cleanLine);
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    if (!lines.length) {
      warnings.push(code === 'mofa' ? '请先粘贴法术原文。' : '请先粘贴技能原文。');
      return { professionCode: code, name: '', fields: fields, warnings: warnings, raw: source };
    }

    var firstLabel = -1;
    // A bracketed first line is the name, even when it could also read as a column
    // heading (e.g. a 灵术 name ending in 「灵术」).
    for (var i = NAME_LINE_RE.test(lines[0]) ? 1 : 0; i < lines.length; i += 1) {
      if (lines[i] && isFieldLine(lines[i], config, roleOf)) { firstLabel = i; break; }
    }
    var secondAt = findSecondSkillStart(lines, firstLabel >= 0 ? firstLabel + 1 : 1, config, roleOf);
    if (secondAt >= 0) lines = lines.slice(0, secondAt);

    var buffers = {};
    profession.fields.forEach(function (field) { buffers[field.key] = []; });
    var unknownLabels = 0;
    var preEnd = firstLabel >= 0 ? firstLabel : lines.length;
    var parts = classifyPreamble(lines.slice(0, preEnd).filter(Boolean));
    if (parts.tagLines.length) {
      var tagText = normalizeTagLines(parts.tagLines);
      if (tagsKey) buffers[tagsKey].push(tagText); else buffers[restKey].push(parts.tagLines.join('\n'));
    }
    parts.rest.forEach(function (line) {
      if (SHORT_LABEL_RE.test(line)) unknownLabels += 1;
      buffers[restKey].push(line);
    });

    if (firstLabel >= 0) {
      var state = null;
      for (var j = firstLabel; j < lines.length; j += 1) {
        var line = lines[j];
        var heading = line ? parseFieldLine(line, config, roleOf) : null;
        if (heading) {
          if (!has(heading.key)) { buffers[bodyKey].push(line); continue; }
          state = heading.key;
          if (heading.rest) buffers[state].push(heading.rest);
          continue;
        }
        if (!line) {
          if (state !== null && BODY_ROLES[roleOf[state]]) buffers[state].push('');
          continue;
        }
        var continues = state !== null && (BODY_ROLES[roleOf[state]] || config.multiline[state] === true);
        if (!continues) {
          // A one-line column just ended: the next unlabelled line opens the body.
          if (SHORT_LABEL_RE.test(line)) unknownLabels += 1;
          state = bodyKey;
        }
        buffers[state].push(line);
      }
    }

    profession.fields.forEach(function (field) {
      var value = buffers[field.key].join('\n').replace(/\n{3,}/g, '\n\n').trim();
      if (field.role === 'tags' && value) value = normalizeTagLines(value.split('\n'));
      if (value) fields[field.key] = value;
    });

    if (!parts.name) warnings.push('未识别到技能名称，请手动填写。');
    if (tagsKey && !fields[tagsKey]) warnings.push('未识别到特征行，可手动补充；不填不影响添加。');
    (config.missing || []).forEach(function (pair) {
      if (!fields[pair[0]]) warnings.push(pair[1]);
    });
    if (unknownLabels) warnings.push('有 ' + unknownLabels + ' 行「标签：内容」未能归入任何栏目，已保留在正文里。');
    if (secondAt >= 0) warnings.push('检测到第 2 条技能原文的开头，只解析了第一条。');
    return { professionCode: code, name: parts.name, fields: fields, warnings: warnings, raw: source };
  }

  /** Guess the profession of a pasted text from the labels it uses. */
  function detectProfession(raw) {
    var text = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = text.split('\n').map(cleanLine).filter(Boolean);
    var scores = { wuzhe: 0, keji: 0, qiyue: 0, mofa: 0, yineng: 0, miqi: 0 };
    var reasons = [];
    function has(re) { return lines.some(function (line) { return re.test(line); }); }
    if (has(/^铸造魂力\s*[:：]/)) { scores.miqi += 3; reasons.push('铸造魂力'); }
    if (has(/^品质\s*[:：]/) && has(/^(?:来源|冷却|消耗)\s*[:：]/)) { scores.miqi += 2; reasons.push('品质与来源/冷却/消耗'); }
    if (has(/^[〖【\[]?(?:自身需求|设备需求)[〗】\]]?\s*[:：]/)) { scores.keji += 3; reasons.push('自身需求/设备需求'); }
    if (has(LEVEL_LINE_RE)) { scores.keji += 1; reasons.push('lv 等级行'); }
    if (has(/^代偿\s*[:：]/) && has(/^约束\s*[:：]/)) { scores.qiyue += 3; reasons.push('代偿与约束'); }
    else if (has(/^代偿\s*[:：]/)) { scores.qiyue += 1; reasons.push('代偿'); }
    if (has(/^(?:施法时间|施法距离|释放难度|施法难度|施放难度|持续时间|前提条件|其他条件)\s*[:：]/)) { scores.mofa += 3; reasons.push('施法参数'); }
    if (has(SCHOOL_LINE_RE) || has(/^学派\s*[:：]/)) { scores.yineng += 3; reasons.push('学派'); }
    if (has(/^(?:学习条件|需求)\s*[:：]/)) { scores.wuzhe += 1; scores.yineng += 1; reasons.push('学习条件'); }
    if (has(/^(?:被动效果|主动效果)\s*[:：]/)) { scores.wuzhe += 1; scores.yineng += 1; reasons.push('被动/主动效果'); }
    if (has(NUMBERED_EFFECT_RE)) { scores.wuzhe += 1; reasons.push('效果N'); }
    if (has(/^效果\s*[:：]/)) { scores.wuzhe += 1; reasons.push('效果'); }
    var order = ['wuzhe', 'keji', 'qiyue', 'mofa', 'yineng', 'miqi'];
    var best = '';
    var bestScore = 0;
    var second = 0;
    order.forEach(function (code) {
      if (scores[code] > bestScore) { second = bestScore; bestScore = scores[code]; best = code; }
      else if (scores[code] > second) second = scores[code];
    });
    return { code: best, score: bestScore, confident: bestScore >= 3 && second < bestScore, reasons: reasons };
  }

  // ------------------------------------------------------------------------
  // Value references, formulas and self-bonuses found in skill text
  // ------------------------------------------------------------------------
  var ATTR_KEYS = [['strength', '力量'], ['agility', '敏捷'], ['constitution', '体质'], ['intelligence', '智力'], ['temperament', '气质'], ['willpower', '意志'], ['perception', '感知']];
  var DAMAGE_TYPES = [['all', '全能'], ['physical', '物理'], ['energy', '能量'], ['magic', '魔法'], ['science', '科学'], ['mental', '精神']];
  var CLASS_NAMES = ['武者', '科技战士', '契约人', '魔法师', '异能者', '秘器师', '传承人', '超级使用者'];
  var LEVEL_OWNER_SRC = '(?:武者|科技战士|契约人|魔法师|异能者|秘器师|传承人|超级使用者|人物|角色|自身|自己|你|你的|当前|职业|战职)';
  var LEVEL_SRC = LEVEL_OWNER_SRC + '?等级';
  var RAISE_VERBS = '增加|提升|上升|提高|获得|额外';
  var NUM_SRC = '\\d+(?:\\.\\d+)?';
  var CN_NUM_SRC = '[零一二两三四五六七八九十百]+';
  var OTHER_TARGET_RE = /目标|敌人|敌方|对方|他人|别人|队友|友方|我方|受术者|施法对象|范围内|周围|生物|单位|玩家|角色(?!等级)|人物(?!等级)/;
  var CONDITIONAL_RE = /暂时|临时|持续|回合|分钟|小时|期间|状态|若|如果|当|只要|除非|消耗|直到|之后|失效|闭目|致盲|专注|失去|减少|降低|扣除|扣减|下降|减半|惩罚|代价|替换|触发|时自动|时，|时。|时$/;
  var QUALIFIER_RE = /(?:^|[^可])以|对|针对|带有|具有|使用|施展|释放|发出|造成|受到|用于|面对|处于|每/;
  var CLAUSE_RE = /[，。；！？、,;!?「」『』【】〖〗《》\[\]()（）“”"']/;
  var SENTENCE_RE = /[。！？!?；;\n]/;

  function buildReferenceTable(extraNames) {
    var list = [];
    function add(pattern, key, formulaName) { list.push({ pattern: pattern, key: key, formulaName: formulaName }); }
    ATTR_KEYS.forEach(function (pair) {
      var attrKey = pair[0];
      var name = pair[1];
      var totalKey = attrKey === 'intelligence' ? 'int.max' : 'attr.' + attrKey + '.total';
      add(name + '天赋', 'attr.' + attrKey + '.talent', name + '天赋');
      add(name + '属性值', totalKey, name);
      add(name + '属性', totalKey, name);
      add(name + '值', totalKey, name);
      add(name, totalKey, name);
    });
    add('意志力', 'attr.willpower.total', '意志');
    CLASS_NAMES.forEach(function (cls) { add(cls + '等级', 'level', '等级'); });
    add('人物等级', 'level', '等级');
    add('角色等级', 'level', '等级');
    add('自身等级', 'level', '等级');
    add('等级', 'level', '等级');
    add('当前生命值', 'hp.current', '当前生命');
    add('当前生命', 'hp.current', '当前生命');
    add('生命值上限', 'hp.max', '生命上限');
    add('生命上限', 'hp.max', '生命上限');
    add('生命最大值', 'hp.max', '生命上限');
    add('生命值', 'hp.max', '生命上限');
    add('生命', 'hp.max', '生命上限');
    add('当前精神力', 'sp.current', '当前精神');
    add('当前精神', 'sp.current', '当前精神');
    add('精神力上限', 'sp.max', '精神上限');
    add('精神上限', 'sp.max', '精神上限');
    add('精神力最大值', 'sp.max', '精神上限');
    add('精神力', 'sp.max', '精神上限');
    add('精神值', 'sp.max', '精神上限');
    add('当前智力', 'int.current', '当前智力');
    add('智力上限', 'int.max', '智力上限');
    add('当前气', 'qi.current', '当前气');
    add('气的最大值', 'qi.max', '气上限');
    add('气最大值', 'qi.max', '气上限');
    add('气的上限', 'qi.max', '气上限');
    add('「气」的上限', 'qi.max', '气上限');
    add('「气」上限', 'qi.max', '气上限');
    add('气上限', 'qi.max', '气上限');
    add('护甲值', 'special.armor', '护甲');
    add('护甲', 'special.armor', '护甲');
    add('抗性', 'special.resistance', '抗性');
    add('命中率', 'special.hit', '命中');
    add('命中', 'special.hit', '命中');
    DAMAGE_TYPES.forEach(function (pair) {
      var typeKey = pair[0];
      var name = pair[1];
      add(name + '伤害减伤', 'special.dr_' + typeKey, name + '减伤');
      add(name + '伤害增伤', 'special.db_' + typeKey, name + '增伤');
      add(name + '减伤', 'special.dr_' + typeKey, name + '减伤');
      add(name + '增伤', 'special.db_' + typeKey, name + '增伤');
    });
    for (var i = 0; i < 7; i += 1) add('自定义' + (i + 1), 'custom.' + i, '自定义' + (i + 1));
    add('技能数量', 'skills.active', '技能数量');
    (extraNames || []).forEach(function (entry) {
      if (entry && typeof entry.name === 'string' && entry.name.trim() && entry.key) add(entry.name.trim(), entry.key, entry.name.trim());
    });
    list.sort(function (a, b) { return b.pattern.length - a.pattern.length || a.pattern.localeCompare(b.pattern, 'zh-CN'); });
    return list;
  }

  function matchRefAt(text, pos, table) {
    for (var i = 0; i < table.length; i += 1) {
      var pattern = table[i].pattern;
      if (text.substr(pos, pattern.length) === pattern) return table[i];
    }
    return null;
  }

  function lookupRef(text, table) {
    for (var i = 0; i < table.length; i += 1) {
      if (table[i].pattern === text) return table[i];
    }
    return null;
  }

  function findReferences(text, table) {
    var hits = [];
    var i = 0;
    while (i < text.length) {
      var entry = matchRefAt(text, i, table);
      if (entry) {
        hits.push({ index: i, length: entry.pattern.length, entry: entry });
        i += entry.pattern.length;
      } else i += 1;
    }
    return hits;
  }

  function normalizeForScan(text) {
    return String(text == null ? '' : text)
      .replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFF10 + 48); })
      .replace(/[＋]/g, '+').replace(/[－−—]/g, '-').replace(/[×＊]/g, '*').replace(/[÷／∕]/g, '/')
      .replace(/（/g, '(').replace(/）/g, ')');
  }

  var CN_DIGITS = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
  function parseAmount(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
      var n = Number(raw);
      return Number.isFinite(n) ? n : null;
    }
    if (raw === '半') return 0.5;
    var total = 0;
    var current = 0;
    var seen = false;
    for (var i = 0; i < raw.length; i += 1) {
      var ch = raw[i];
      if (Object.prototype.hasOwnProperty.call(CN_DIGITS, ch)) { current = CN_DIGITS[ch]; seen = true; continue; }
      if (ch === '十') { total += (current || 1) * 10; current = 0; seen = true; continue; }
      if (ch === '百') { total += (current || 1) * 100; current = 0; seen = true; continue; }
      return null;
    }
    return seen ? total + current : null;
  }

  // Targets a detected bonus may change.
  var TARGETS = (function () {
    var list = [];
    function add(pattern, target, label) { list.push({ pattern: pattern, target: target, label: label }); }
    DAMAGE_TYPES.forEach(function (pair) {
      add(pair[1] + '伤害减伤', 'special.dr_' + pair[0], pair[1] + '减伤');
      add(pair[1] + '伤害增伤', 'special.db_' + pair[0], pair[1] + '增伤');
      add(pair[1] + '减伤', 'special.dr_' + pair[0], pair[1] + '减伤');
      add(pair[1] + '增伤', 'special.db_' + pair[0], pair[1] + '增伤');
    });
    add('生命值上限', 'hp.max', '生命上限');
    add('生命上限', 'hp.max', '生命上限');
    add('精神力上限', 'sp.max', '精神上限');
    add('精神上限', 'sp.max', '精神上限');
    add('气的最大值', 'qi.max', '气上限');
    add('气最大值', 'qi.max', '气上限');
    add('气的上限', 'qi.max', '气上限');
    add('「气」的上限', 'qi.max', '气上限');
    add('「气」上限', 'qi.max', '气上限');
    add('气上限', 'qi.max', '气上限');
    add('护甲值', 'special.armor', '护甲');
    add('护甲', 'special.armor', '护甲');
    add('抗性', 'special.resistance', '抗性');
    add('命中率', 'special.hit', '命中');
    add('命中', 'special.hit', '命中');
    ATTR_KEYS.forEach(function (pair) {
      add(pair[1] + '属性', 'attr.' + pair[0], pair[1]);
      add(pair[1] + '值', 'attr.' + pair[0], pair[1]);
      add(pair[1], 'attr.' + pair[0], pair[1]);
    });
    list.sort(function (a, b) { return b.pattern.length - a.pattern.length; });
    return list;
  })();
  var TARGET_LOOKUP = Object.create(null);
  TARGETS.forEach(function (entry) { if (!TARGET_LOOKUP[entry.pattern]) TARGET_LOOKUP[entry.pattern] = entry; });
  var ALL_ATTR_TARGETS = ATTR_KEYS.map(function (pair) { return { target: 'attr.' + pair[0], label: pair[1] }; });
  var ALL_ATTR_SRC = '全属性|所有属性|全部属性|七项属性|所有基础属性|全基础属性';

  function lookupTarget(text) {
    return TARGET_LOOKUP[text] || null;
  }

  function targetLabel(target) {
    var attr = /^attr\.([a-z]+)$/.exec(target);
    if (attr) {
      for (var i = 0; i < ATTR_KEYS.length; i += 1) if (ATTR_KEYS[i][0] === attr[1]) return ATTR_KEYS[i][1];
      return target;
    }
    var special = /^special\.(armor|resistance|hit|dr_(\w+)|db_(\w+))$/.exec(target);
    if (special) {
      if (special[1] === 'armor') return '护甲';
      if (special[1] === 'resistance') return '抗性';
      if (special[1] === 'hit') return '命中';
      var typeKey = special[2] || special[3];
      for (var k = 0; k < DAMAGE_TYPES.length; k += 1) {
        if (DAMAGE_TYPES[k][0] === typeKey) return DAMAGE_TYPES[k][1] + (special[2] ? '减伤' : '增伤');
      }
      return target;
    }
    if (target === 'hp.max') return '生命上限';
    if (target === 'sp.max') return '精神上限';
    if (target === 'qi.max') return '气上限';
    var custom = /^custom\.(\d)$/.exec(target);
    if (custom) return '自定义' + (Number(custom[1]) + 1);
    return target;
  }

  function bonusTargetOptions() {
    var out = [];
    ATTR_KEYS.forEach(function (pair) { out.push({ target: 'attr.' + pair[0], label: pair[1] }); });
    out.push({ target: 'special.armor', label: '护甲' });
    out.push({ target: 'special.resistance', label: '抗性' });
    out.push({ target: 'special.hit', label: '命中' });
    DAMAGE_TYPES.forEach(function (pair) {
      out.push({ target: 'special.dr_' + pair[0], label: pair[1] + '减伤' });
      out.push({ target: 'special.db_' + pair[0], label: pair[1] + '增伤' });
    });
    out.push({ target: 'hp.max', label: '生命上限' });
    out.push({ target: 'sp.max', label: '精神上限' });
    out.push({ target: 'qi.max', label: '气上限' });
    for (var i = 0; i < 7; i += 1) out.push({ target: 'custom.' + i, label: '自定义' + (i + 1) });
    return out;
  }

  function detectBonuses(field, table) {
    var rows = [];
    if (field.role !== 'effect' && field.role !== 'description') return rows;
    var text = normalizeForScan(field.text);
    var targetAlt = alternation(TARGETS.map(function (entry) { return entry.pattern; }));
    var refAlt = alternation(table.map(function (entry) { return entry.pattern; }));
    var flatGuard = '(?!倍|分之|％|%|d\\d)';
    var patterns = [
      { kind: 'level', re: new RegExp('(' + targetAlt + ')\\s*的?\\s*(?:\\+|＋)?\\s*(?:' + RAISE_VERBS + '|变为|变成)\\s*了?\\s*' + LEVEL_OWNER_SRC + '?\\s*的?\\s*(' + LEVEL_SRC + ')', 'g'),
        map: function (m) { return { targets: [lookupTarget(m[1])], formula: '等级' }; } },
      { kind: 'reference', re: new RegExp('(' + targetAlt + ')\\s*的?\\s*(?:暂时|临时|永久)?\\s*(?:' + RAISE_VERBS + '|变为|变成)\\s*了?\\s*(?:自身|自己|你|你的)?\\s*(' + refAlt + ')\\s*的?\\s*(?:数值|属性值|值|一半|两倍|' + NUM_SRC + '倍)', 'g'),
        map: function (m) { var entry = lookupRef(m[2], table); return { targets: [lookupTarget(m[1])], formula: entry ? entry.formulaName : '' }; } },
      { kind: 'number', re: new RegExp('(' + targetAlt + ')\\s*的?\\s*(?:\\+|＋|' + RAISE_VERBS + ')\\s*(' + NUM_SRC + ')\\s*点?' + flatGuard, 'g'),
        map: function (m) { return { targets: [lookupTarget(m[1])], formula: m[2] }; } },
      { kind: 'number', re: new RegExp('(?:' + RAISE_VERBS + ')\\s*((?:' + NUM_SRC + '|' + CN_NUM_SRC + ')\\s*点)\\s*的?\\s*(' + targetAlt + ')', 'g'),
        map: function (m) { return { targets: [lookupTarget(m[2])], formula: m[1].replace(/\s*点$/, '') }; } },
      { kind: 'level', re: new RegExp('(?:' + RAISE_VERBS + ')\\s*' + LEVEL_OWNER_SRC + '?\\s*的?\\s*(' + LEVEL_SRC + ')\\s*的?\\s*(' + targetAlt + ')', 'g'),
        map: function (m) { return { targets: [lookupTarget(m[2])], formula: '等级' }; } },
      { kind: 'reference', re: new RegExp('(' + LEVEL_SRC + '|' + refAlt + ')\\s*[」』】〗\\]]?\\s*点\\s*(' + targetAlt + ')', 'g'),
        map: function (m) { var entry = lookupRef(m[1], table); return { targets: [lookupTarget(m[2])], formula: /等级$/.test(m[1]) ? '等级' : (entry ? entry.formulaName : '') }; } },
      { kind: 'number', re: new RegExp('(?:' + ALL_ATTR_SRC + ')\\s*(?:\\+|＋|' + RAISE_VERBS + ')\\s*(' + NUM_SRC + ')\\s*点?' + flatGuard, 'g'),
        map: function (m) { return { targets: ALL_ATTR_TARGETS, formula: m[1] }; } },
    ];
    splitWithSpans(text, SENTENCE_RE).forEach(function (sentence) {
      var claimed = [];
      var found = [];
      patterns.forEach(function (pattern) {
        pattern.re.lastIndex = 0;
        var m;
        while ((m = pattern.re.exec(sentence.text))) {
          var start = sentence.start + m.index;
          var end = start + m[0].length;
          if (overlaps(claimed, start, end)) continue;
          var mapped = pattern.map(m);
          if (!mapped.targets.length || mapped.targets.some(function (t) { return !t; })) continue;
          if (pattern.kind === 'number') {
            var amount = parseAmount(mapped.formula);
            if (amount === null) continue;
            mapped.formula = String(amount);
          }
          claimed.push({ start: start, end: end });
          found.push({ start: start, end: end, snippet: m[0].trim(), targets: mapped.targets, formula: mapped.formula, kind: pattern.kind });
        }
      });
      if (!found.length) return;
      var rest = sentence.text;
      claimed.slice().sort(function (a, b) { return b.start - a.start; }).forEach(function (span) {
        rest = rest.slice(0, span.start - sentence.start) + rest.slice(span.end - sentence.start);
      });
      var reasons = [];
      if (field.fieldKey !== '被动效果') reasons.push('不在「被动效果」栏');
      if (OTHER_TARGET_RE.test(sentence.text)) reasons.push('句子指向其他对象');
      if (CONDITIONAL_RE.test(sentence.text)) reasons.push('含条件、时限或消耗');
      if (QUALIFIER_RE.test(rest)) reasons.push('带限定词');
      found.forEach(function (item) {
        if (item.kind === 'reference') reasons = reasons.concat(['加多少取决于其他数值']);
        item.targets.forEach(function (target) {
          rows.push({
            key: field.fieldKey + '|bonus|' + target.target + '|' + item.snippet.replace(/\s+/g, ''),
            fieldKey: field.fieldKey, fieldLabel: field.label, snippet: item.snippet,
            target: target.target, targetLabel: target.label, formula: item.formula,
            confidence: reasons.length ? 'candidate' : 'high', reasons: reasons.slice(),
            start: item.start, end: item.end,
          });
        });
      });
    });
    return rows;
  }

  function tokenizeClause(clause, table) {
    var tokens = [];
    var i = 0;
    while (i < clause.length) {
      var entry = matchRefAt(clause, i, table);
      if (entry) {
        tokens.push({ type: 'ref', entry: entry, text: entry.pattern, start: i, end: i + entry.pattern.length });
        i += entry.pattern.length;
        continue;
      }
      var num = clause.slice(i).match(/^\d+(?:\.\d+)?/);
      if (num) {
        var numEnd = i + num[0].length;
        var dice = clause.slice(numEnd).match(/^d\d+/i);
        if (dice) {
          tokens.push({ type: 'other', text: clause.slice(i, numEnd + dice[0].length), start: i, end: numEnd + dice[0].length });
          i = numEnd + dice[0].length;
          continue;
        }
        tokens.push({ type: 'num', text: num[0], start: i, end: numEnd });
        i = numEnd;
        continue;
      }
      var ch = clause[i];
      if ('+-*/'.indexOf(ch) >= 0) { tokens.push({ type: 'op', text: ch, start: i, end: i + 1 }); i += 1; continue; }
      if (ch === '(' || ch === ')') { tokens.push({ type: 'paren', text: ch, start: i, end: i + 1 }); i += 1; continue; }
      var j = i + 1;
      while (j < clause.length && !matchRefAt(clause, j, table) && !/[\d+\-*/()]/.test(clause[j])) j += 1;
      tokens.push({ type: 'other', text: clause.slice(i, j), start: i, end: j });
      i = j;
    }
    return tokens;
  }

  /** Explicit arithmetic such as 意志属性*5, 力量+体质, 命中率+20. */
  function detectOperatorRuns(clause, table) {
    var out = [];
    var tokens = tokenizeClause(clause, table);
    var i = 0;
    while (i < tokens.length) {
      if (tokens[i].type === 'other') { i += 1; continue; }
      var j = i;
      while (j < tokens.length && tokens[j].type !== 'other') j += 1;
      var run = tokens.slice(i, j);
      while (run.length && (run[0].type === 'op' || run[0].type === 'paren')) run.shift();
      while (run.length && (run[run.length - 1].type === 'op' || run[run.length - 1].type === 'paren')) run.pop();
      var refs = run.filter(function (t) { return t.type === 'ref'; }).length;
      var ops = run.filter(function (t) { return t.type === 'op'; }).length;
      var depth = 0;
      var balanced = true;
      run.forEach(function (t) {
        if (t.type === 'paren') depth += t.text === '(' ? 1 : -1;
        if (depth < 0) balanced = false;
      });
      if (balanced && depth === 0 && refs >= 1 && ops >= 1 && run.length >= 3) {
        var start = run[0].start;
        var end = run[run.length - 1].end;
        if (end - start <= 60) {
          out.push({ start: start, end: end, snippet: clause.slice(start, end).trim(), formula: run.map(function (t) { return t.type === 'ref' ? t.entry.formulaName : t.text; }).join(''), priority: 2 });
        }
      }
      i = j;
    }
    return out;
  }

  /** Phrases such as A和B之和, X的N倍, X的一半, X的十分之一, X视为N倍, N%的X. */
  function detectPhraseCalcs(clause, table) {
    var out = [];
    var refAlt = alternation(table.map(function (entry) { return entry.pattern; }));
    var REF = '(?:' + refAlt + ')';
    var NUM = '(' + NUM_SRC + '|' + CN_NUM_SRC + ')';
    var exprs = [];
    var map = [];
    var working = '';
    var last = 0;
    var k;
    var sumRe = new RegExp('(' + REF + ')\\s*(?:和|与|及|加上)\\s*(' + REF + ')\\s*(?:之和|之合|相加|的和|总和|合计)', 'g');
    var m;
    while ((m = sumRe.exec(clause))) {
      var ea = lookupRef(m[1], table);
      var eb = lookupRef(m[2], table);
      if (!ea || !eb) continue;
      working += clause.slice(last, m.index);
      for (k = last; k < m.index; k += 1) map.push(k);
      var token = '\u27E6' + exprs.length + '\u27E7';
      exprs.push({ formula: '(' + ea.formulaName + '+' + eb.formulaName + ')', text: m[0] });
      for (k = 0; k < token.length; k += 1) map.push(m.index);
      working += token;
      last = m.index + m[0].length;
    }
    working += clause.slice(last);
    for (k = last; k < clause.length; k += 1) map.push(k);
    map.push(clause.length);

    var TOKEN = '(' + REF + '|\u27E6\\d+\u27E7)';
    function resolveToken(text) {
      var hit = /^\u27E6(\d+)\u27E7$/.exec(text);
      if (hit) return exprs[Number(hit[1])];
      var entry = lookupRef(text, table);
      return entry ? { formula: entry.formulaName, text: text } : null;
    }
    function amount(text) {
      var n = parseAmount(text);
      return n === null ? null : String(n);
    }
    var patterns = [
      { re: new RegExp(TOKEN + '\\s*(?:属性|值)?\\s*的?\\s*' + NUM + '\\s*倍', 'g'), build: function (mm) { var t = resolveToken(mm[1]); var n = amount(mm[2]); return t && n !== null ? t.formula + '*' + n : null; } },
      { re: new RegExp(NUM + '\\s*倍\\s*的?\\s*' + TOKEN, 'g'), build: function (mm) { var t = resolveToken(mm[2]); var n = amount(mm[1]); return t && n !== null ? n + '*' + t.formula : null; } },
      { re: new RegExp(TOKEN + '\\s*(?:属性|值)?\\s*的?\\s*(?:一半|半数)', 'g'), build: function (mm) { var t = resolveToken(mm[1]); return t ? t.formula + '/2' : null; } },
      // 「N分之M」是 M/N：十分之一 = 1/10。
      { re: new RegExp(TOKEN + '\\s*(?:属性|值)?\\s*的?\\s*' + NUM + '\\s*分之\\s*' + NUM, 'g'), build: function (mm) { var t = resolveToken(mm[1]); var denominator = amount(mm[2]); var numerator = amount(mm[3]); return t && denominator !== null && numerator !== null && Number(denominator) !== 0 ? t.formula + '*' + numerator + '/' + denominator : null; } },
      { re: new RegExp(TOKEN + '\\s*(?:属性|值)?\\s*(?:视为|变为|变成|等于)\\s*' + NUM + '\\s*倍', 'g'), build: function (mm) { var t = resolveToken(mm[1]); var n = amount(mm[2]); return t && n !== null ? t.formula + '*' + n : null; } },
      { re: new RegExp(NUM + '\\s*[%％]\\s*的?\\s*' + TOKEN, 'g'), build: function (mm) { var t = resolveToken(mm[2]); var n = amount(mm[1]); return t && n !== null ? t.formula + '*' + n + '/100' : null; } },
    ];
    patterns.forEach(function (pattern) {
      pattern.re.lastIndex = 0;
      var hit;
      while ((hit = pattern.re.exec(working))) {
        var formula = pattern.build(hit);
        if (!formula) continue;
        var start = map[hit.index];
        var end = map[hit.index + hit[0].length];
        if (typeof start !== 'number' || typeof end !== 'number') continue;
        var snippet = working.slice(hit.index, hit.index + hit[0].length).replace(/\u27E6(\d+)\u27E7/g, function (whole, idx) { return exprs[Number(idx)].text; }).trim();
        out.push({ start: start, end: end, snippet: snippet, formula: formula, priority: 1 });
      }
    });
    return out;
  }

  /** Rates such as 每10点智力可以增加10分钟 → 智力/10*10. */
  function detectRateCalcs(clause, table) {
    var out = [];
    var refAlt = alternation(table.map(function (entry) { return entry.pattern; }));
    var REF = '(' + refAlt + ')';
    var withAmount = new RegExp('每\\s*(\\d+(?:\\.\\d+)?)\\s*点?\\s*' + REF + '([^\\d]{0,12}?)(\\d+(?:\\.\\d+)?)', 'g');
    var m;
    while ((m = withAmount.exec(clause))) {
      var entry = lookupRef(m[2], table);
      if (!entry || Number(m[1]) === 0) continue;
      out.push({ start: m.index, end: m.index + m[0].length, snippet: m[0].trim(), formula: entry.formulaName + '/' + m[1] + '*' + m[4], priority: 0 });
    }
    var plain = new RegExp('每\\s*(\\d+(?:\\.\\d+)?)\\s*点?\\s*' + REF, 'g');
    while ((m = plain.exec(clause))) {
      var entry2 = lookupRef(m[2], table);
      if (!entry2 || Number(m[1]) === 0) continue;
      var start = m.index;
      var end = m.index + m[0].length;
      if (out.some(function (row) { return start < row.end && end > row.start; })) continue;
      out.push({ start: start, end: end, snippet: m[0].trim(), formula: entry2.formulaName + '/' + m[1], priority: 0 });
    }
    return out;
  }

  function detectCalcs(field, table) {
    var rows = [];
    var text = normalizeForScan(field.text);
    var DICE = diceTools();
    var diceRows = [];
    if (DICE && typeof DICE.scanDiceExpressionsInText === 'function') {
      try {
        diceRows = DICE.scanDiceExpressionsInText(text, table).map(function (item) {
          return {
            key: field.fieldKey + '|calc|' + item.snippet.replace(/\s+/g, ''),
            fieldKey: field.fieldKey, fieldLabel: field.label, snippet: item.snippet,
            formula: item.formula, start: item.start, end: item.end, priority: -1,
            isDice: true, contextLabel: item.contextLabel || '',
          };
        });
      } catch (error) {
        diceRows = [];
      }
    }
    diceRows.forEach(function (row) { rows.push(row); });
    var claimed = diceRows.map(function (row) { return { start: row.start, end: row.end }; });
    splitWithSpans(text, CLAUSE_RE).forEach(function (clause) {
      var found = detectRateCalcs(clause.text, table)
        .concat(detectPhraseCalcs(clause.text, table))
        .concat(detectOperatorRuns(clause.text, table));
      if (!found.length) return;
      found.sort(function (a, b) { return a.priority - b.priority || a.start - b.start; });
      var kept = claimed.slice();
      found.forEach(function (item) {
        var start = clause.start + item.start;
        var end = clause.start + item.end;
        if (overlaps(kept, start, end)) return;
        kept.push({ start: start, end: end });
        rows.push({
          key: field.fieldKey + '|calc|' + item.snippet.replace(/\s+/g, ''),
          fieldKey: field.fieldKey, fieldLabel: field.label, snippet: item.snippet, formula: item.formula,
          start: start, end: end, isDice: false, contextLabel: item.contextLabel || '',
        });
      });
    });
    rows.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    return rows;
  }

  function clauseAt(text, index) {
    var spans = splitWithSpans(text, CLAUSE_RE);
    for (var i = 0; i < spans.length; i += 1) {
      if (index >= spans[i].start && index < spans[i].start + spans[i].text.length) {
        var value = spans[i].text.trim();
        return value.length > 80 ? value.slice(0, 80) + '…' : value;
      }
    }
    return '';
  }

  var scanCache = new Map();
  var SCAN_CACHE_LIMIT = 300;

  /** Everything the card can recognise in one skill's own column text (personal notes excluded). */
  function scanSkillEffects(skill, schema, options) {
    var profession = professionOf(schema, skill && skill.professionCode);
    if (!profession) return { mentions: [], calcs: [], bonuses: [] };
    var extraNames = (options && options.extraNames) || [];
    var cacheKey = profession.code + '\u0001' + JSON.stringify((skill && skill.fields) || {}) + '\u0001' + JSON.stringify(extraNames);
    var cached = scanCache.get(cacheKey);
    if (cached) return cached;
    var table = buildReferenceTable(extraNames);
    var mentionMap = new Map();
    var calcs = [];
    var bonuses = [];
    var seenCalc = Object.create(null);
    var seenBonus = Object.create(null);
    var referenceHits = [];
    profession.fields.forEach(function (field) {
      var value = String((skill.fields && skill.fields[field.key]) || '');
      if (!value.trim()) return;
      var info = { fieldKey: field.key, label: field.label || field.key, role: field.role, text: normalizeForScan(value) };
      findReferences(info.text, table).forEach(function (hit) {
        referenceHits.push({ hit: hit, info: info });
      });
      var bonusRows = detectBonuses(info, table);
      bonusRows.forEach(function (row) {
        if (seenBonus[row.key]) return;
        seenBonus[row.key] = true;
        bonuses.push(row);
      });
      detectCalcs(info, table).forEach(function (row) {
        if (seenCalc[row.key]) return;
        if (bonusRows.some(function (bonus) { return row.start < bonus.end && row.end > bonus.start; })) return;
        seenCalc[row.key] = true;
        calcs.push(row);
      });
    });
    // Attributes actually used by a calculation or bonus are never treated as prose noise.
    var usedReferenceKeys = Object.create(null);
    function markFormulaReferences(formula) {
      findReferences(normalizeForScan(String(formula || '')), table).forEach(function (hit) {
        if (hit.entry && hit.entry.key) usedReferenceKeys[hit.entry.key] = true;
      });
    }
    calcs.forEach(function (row) { markFormulaReferences(row.formula); });
    bonuses.forEach(function (row) { markFormulaReferences(row.formula); });
    function isNoiseReference(hit, text) {
      var key = hit.entry.key;
      var from = Math.max(0, hit.index - 16);
      var to = Math.min(text.length, hit.index + hit.length + 16);
      var context = text.slice(from, to);
      if (key === 'special.hit') {
        return /未命中|击中|命中目标|命中时|命中后|命中敌|被命中|再次命中|自动命中/.test(context);
      }
      if (key === 'special.armor' || key === 'special.resistance') {
        return /绕过.*护甲|无视.*护甲|穿透.*护甲|忽略.*护甲|敌方护甲|目标护甲|体外表护甲|外置护盾|削减.*护甲|降低目标.*护甲/.test(context);
      }
      if (key === 'level') {
        return /(?:击退|技能|法术|危险|威胁|难度|装备|物品|权限|警戒|警报|危害|品质|熟练|星|等)等级|等级(?:提升|下降|上限)/.test(context) && !/(?:角色|人物|自身|职业|当前)等级/.test(context);
      }
      return false;
    }
    referenceHits.forEach(function (item) {
      var hit = item.hit;
      var info = item.info;
      var key = hit.entry.key;
      if (!usedReferenceKeys[key] && isNoiseReference(hit, info.text)) return;
      var id = key || ('name:' + hit.entry.pattern);
      var mention = mentionMap.get(id);
      if (!mention) {
        mention = { key: key, label: hit.entry.formulaName, variants: [], fields: [], snippets: [] };
        mentionMap.set(id, mention);
      }
      if (mention.variants.indexOf(hit.entry.pattern) < 0) mention.variants.push(hit.entry.pattern);
      if (mention.fields.indexOf(info.fieldKey) < 0) mention.fields.push(info.fieldKey);
      if (mention.snippets.length < 3) {
        var snippet = clauseAt(info.text, hit.index);
        if (snippet && !mention.snippets.some(function (entry) { return entry.text === snippet; })) {
          mention.snippets.push({ fieldKey: info.fieldKey, fieldLabel: info.label, text: snippet });
        }
      }
    });
    var result = { mentions: Array.from(mentionMap.values()), calcs: calcs, bonuses: bonuses };
    if (scanCache.size >= SCAN_CACHE_LIMIT) scanCache.clear();
    scanCache.set(cacheKey, result);
    return result;
  }

  function extraNamesFor(character) {
    var seen = Object.create(null);
    var out = [];
    (Array.isArray(character && character.resources) ? character.resources : []).forEach(function (resource) {
      if (!resource || typeof resource.id !== 'string') return;
      var name = String(resource.name || '').trim();
      if (!name) return;
      if (seen[name]) { seen[name].key = null; return; }
      seen[name] = { name: name, key: 'resource.' + resource.id };
      out.push(seen[name]);
    });
    return out;
  }

  function checkFormula(text, catalog, FT) {
    var source = String(text == null ? '' : text).trim();
    if (!source) return { valid: false, error: '请输入算式或数值' };
    if (!FT || !catalog) return { valid: false, error: '读不到可引用的数值' };
    var DICE = diceTools();
    if (DICE && typeof DICE.hasDiceSyntax === 'function' && DICE.hasDiceSyntax(source)) {
      var dice = DICE.parseDiceExpression(source, catalog, FT);
      if (!dice || !dice.ok) return { valid: false, error: (dice && dice.error) || '骰式无法解析' };
      return { valid: true, error: '' };
    }
    var parsed = FT.parseExpression(source, catalog);
    if (!parsed.ok) return { valid: false, error: parsed.error };
    for (var i = 0; i < parsed.refs.length; i += 1) {
      var resolved = catalog.resolve(parsed.refs[i].name);
      if (!resolved.ok) return { valid: false, error: resolved.message };
    }
    return { valid: true, error: '' };
  }

  /**
   * Merge automatic rows with the player's saved edits. Bonus rows default to
   * enabled only when the sentence is passive, about the character itself and
   * unconditional; every other detection stays a candidate until switched on.
   */
  function resolveSkillEffects(skill, schema, options) {
    options = options || {};
    var FT = formulaTools();
    var DICE = diceTools();
    var catalog = options.catalog || null;
    var scanned = scanSkillEffects(skill, schema, { extraNames: options.extraNames || (options.character ? extraNamesFor(options.character) : []) });
    var overrides = skill && skill.effectOverrides && typeof skill.effectOverrides === 'object' && !Array.isArray(skill.effectOverrides) ? skill.effectOverrides : {};
    var used = Object.create(null);
    function overrideFor(key) {
      var value = overrides[key];
      return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    }
    var bonuses = scanned.bonuses.map(function (row) {
      used[row.key] = true;
      var ov = overrideFor(row.key);
      var formula = ov && typeof ov.formula === 'string' && ov.formula.trim() ? ov.formula.trim() : row.formula;
      var enabled = ov && typeof ov.enabled === 'boolean' ? ov.enabled : row.confidence === 'high';
      var deleted = Boolean(ov && ov.deleted === true);
      var snippet = ov && typeof ov.snippet === 'string' && ov.snippet.trim() ? ov.snippet.trim() : row.snippet;
      var check = checkFormula(formula, catalog, FT);
      return {
        key: row.key, kind: 'bonus', origin: ov ? 'edited' : 'auto', fieldKey: row.fieldKey, fieldLabel: row.fieldLabel,
        snippet: snippet, autoSnippet: row.snippet, target: row.target, targetLabel: row.targetLabel, formula: formula, autoFormula: row.formula,
        enabled: deleted ? false : enabled, deleted: deleted, confidence: row.confidence, reasons: row.reasons.slice(), valid: check.valid, error: check.error,
      };
    });
    var calcs = [];
    scanned.calcs.forEach(function (row) {
      var ov = overrideFor(row.key);
      var formula = ov && typeof ov.formula === 'string' && ov.formula.trim() ? ov.formula.trim() : row.formula;
      var deleted = Boolean(ov && ov.deleted === true);
      if (!deleted && !checkFormula(formula, catalog, FT).valid) return;
      var isDice = Boolean(DICE && DICE.hasDiceSyntax(formula));
      // Constant-only dice that were already present in older official texts stay
      // out of the automatic calc list; explicit edits and manual dice still work.
      if (!deleted && !ov && row.isDice && isDice && DICE && typeof DICE.parseDiceExpression === 'function') {
        var parsedDice = DICE.parseDiceExpression(formula, catalog, FT);
        if (parsedDice && parsedDice.ok && (!parsedDice.refs || !parsedDice.refs.length)) return;
      }
      used[row.key] = true;
      var snippet = ov && typeof ov.snippet === 'string' && ov.snippet.trim() ? ov.snippet.trim() : row.snippet;
      calcs.push({
        key: row.key, kind: 'calc', origin: ov ? 'edited' : 'auto', fieldKey: row.fieldKey, fieldLabel: row.fieldLabel,
        snippet: snippet, autoSnippet: row.snippet, formula: formula, autoFormula: row.formula, deleted: deleted, enabled: !deleted, valid: true, error: '',
        isDice: isDice, contextLabel: row.contextLabel || '', start: row.start, end: row.end,
      });
    });
    var manual = [];
    (Array.isArray(skill && skill.manualEffects) ? skill.manualEffects : []).forEach(function (entry) {
      if (!entry || typeof entry !== 'object') return;
      var kind = entry.kind === 'bonus' ? 'bonus' : entry.kind === 'calc' ? 'calc' : '';
      var formula = typeof entry.formula === 'string' ? entry.formula.trim() : '';
      if (!kind || !formula) return;
      var check = checkFormula(formula, catalog, FT);
      var manualIsDice = Boolean(DICE && DICE.hasDiceSyntax(formula));
      manual.push({
        key: 'manual|' + String(entry.id || manual.length), id: String(entry.id || ''), kind: kind, origin: 'manual',
        fieldKey: '', fieldLabel: '自填', snippet: typeof entry.label === 'string' ? entry.label : '', autoSnippet: '',
        target: kind === 'bonus' ? String(entry.target || '') : '',
        targetLabel: kind === 'bonus' ? targetLabel(String(entry.target || '')) : '', formula: formula, autoFormula: '',
        enabled: entry.enabled !== false, deleted: false, confidence: 'manual', reasons: [], valid: check.valid, error: check.error,
        isDice: manualIsDice, contextLabel: '', start: null, end: null,
      });
    });
    var orphans = Object.keys(overrides).filter(function (key) { return !used[key]; }).map(function (key) {
      return { key: key, formula: typeof overrides[key].formula === 'string' ? overrides[key].formula : '', enabled: typeof overrides[key].enabled === 'boolean' ? overrides[key].enabled : null };
    });
    return {
      mentions: scanned.mentions,
      calcs: calcs.concat(manual.filter(function (row) { return row.kind === 'calc'; })),
      bonuses: bonuses.concat(manual.filter(function (row) { return row.kind === 'bonus'; })),
      orphans: orphans,
    };
  }

  function bonusGroup(target) {
    var attr = /^attr\.([a-z]+)$/.exec(target);
    if (attr) return { kind: 'attributes', key: attr[1], path: 'skillBonuses.attr.' + attr[1] };
    var special = /^special\.([a-z_]+)$/.exec(target);
    if (special) return { kind: 'specials', key: special[1], path: 'skillBonuses.special.' + special[1] };
    if (target === 'hp.max') return { kind: 'hp', key: 'hp', path: 'skillBonuses.hp' };
    if (target === 'sp.max') return { kind: 'sp', key: 'sp', path: 'skillBonuses.sp' };
    if (target === 'qi.max') return { kind: 'qi', key: 'qi', path: 'skillBonuses.qi' };
    var custom = /^custom\.(\d)$/.exec(target);
    if (custom) return { kind: 'customs', key: custom[1], path: 'skillBonuses.custom.' + custom[1] };
    return null;
  }

  /** Bonus items of every active skill (granted spells are standard skills in c.skills), shaped for formula-tools.deriveCharacter. */
  function collectSkillBonuses(character, schema, options) {
    var out = { attributes: {}, specials: {}, hp: [], sp: [], qi: [], customs: {}, rows: [] };
    var FT = formulaTools();
    if (!FT || typeof FT.isSkillActive !== 'function') return out;
    var c = character || {};
    var catalog = (options && options.catalog) || FT.buildCatalog(c);
    var extraNames = (options && options.extraNames) || extraNamesFor(c);

    function addSkillBonuses(skill) {
      var skillName = String(skill.name || '').trim() || '未命名技能';
      var resolved = resolveSkillEffects(skill, schema, { catalog: catalog, extraNames: extraNames });
      resolved.bonuses.forEach(function (row) {
        if (row.deleted || !row.enabled || !row.valid) return;
        var group = bonusGroup(row.target);
        if (!group) return;
        var prepared = FT.prepareLiveFormula(row.formula, catalog);
        if (!prepared.ok) return;
        var bucket = out[group.kind];
        var list = Array.isArray(bucket) ? bucket : (bucket[group.key] || (bucket[group.key] = []));
        var path = group.path + '.' + list.length;
        list.push({ id: skill.id + ':' + row.key, name: '技能加成 · ' + skillName, value: 0, formula: prepared.formula });
        out.rows.push({
          path: path, skillId: skill.id, skillName: skillName, key: row.key, target: row.target, targetLabel: row.targetLabel,
          formula: row.formula, snippet: row.snippet, fieldKey: row.fieldKey, origin: row.origin,
        });
      });
    }

    var seenIds = Object.create(null);
    (Array.isArray(c.skills) ? c.skills : []).forEach(function (skill) {
      if (!skill || typeof skill !== 'object') return;
      if (skill.id) seenIds[skill.id] = true;
      if (!skill.professionCode) return;
      if (skill.bonusEnabled === false) return;
      if (!FT.isSkillActive(c, skill)) return;
      addSkillBonuses(skill);
    });

    // 兼容兜底：未经过 normalizeCharacter 的旧对象仍可能带 magicBaseSpells / addedSpells，
    // 仅在旧数组非空时按 id 去重补扫；已规范化角色的旧数组恒为空，不会重复计算。
    var settings = c.skillSettings && typeof c.skillSettings === 'object' && !Array.isArray(c.skillSettings) ? c.skillSettings : null;
    if (c.profile && c.profile.cls === '魔法师' && settings) {
      var grants = [];
      (Array.isArray(settings.magicBaseSpells) ? settings.magicBaseSpells : []).forEach(function (grant) { grants.push(grant); });
      if (settings.magicCore && typeof settings.magicCore === 'object' && Array.isArray(settings.magicCore.addedSpells)) {
        settings.magicCore.addedSpells.forEach(function (grant) { grants.push(grant); });
      }
      (Array.isArray(settings.magicMarkers) ? settings.magicMarkers : []).forEach(function (marker) {
        if (!marker || typeof marker !== 'object' || marker.equipped === false) return;
        (Array.isArray(marker.addedSpells) ? marker.addedSpells : []).forEach(function (grant) { grants.push(grant); });
      });
      grants.forEach(function (grant) {
        if (!grant || typeof grant !== 'object' || Array.isArray(grant)) return;
        if (grant.bonusEnabled === false) return;
        if (grant.id && seenIds[grant.id]) return;
        if (grant.id) seenIds[grant.id] = true;
        addSkillBonuses({
          id: grant.id,
          name: grant.name,
          professionCode: 'mofa',
          fields: grant.fields || {},
          effectOverrides: grant.effectOverrides,
          manualEffects: grant.manualEffects,
          bonusEnabled: grant.bonusEnabled,
        });
      });
    }
    return out;
  }

  // ------------------------------------------------------------------------
  // Saved player edits (shared by the browser normalizer and the backend)
  // ------------------------------------------------------------------------
  var MAX_FORMULA_LENGTH = 500;
  var MAX_SNIPPET_LENGTH = 200;
  var MAX_OVERRIDES = 50;
  var MAX_MANUAL = 20;
  var TARGET_KEY_RE = /^(?:attr\.(?:strength|agility|constitution|intelligence|temperament|willpower|perception)|special\.(?:armor|resistance|hit|dr_(?:all|physical|energy|magic|science|mental)|db_(?:all|physical|energy|magic|science|mental))|hp\.max|sp\.max|qi\.max|custom\.[0-6])$/;

  /** Keep only well-formed, non-default player edits so untouched skills stay byte-identical. */
  function normalizeEffectState(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    if (raw.bonusEnabled === false) out.bonusEnabled = false;
    var overrides = {};
    if (raw.effectOverrides && typeof raw.effectOverrides === 'object' && !Array.isArray(raw.effectOverrides)) {
      Object.keys(raw.effectOverrides).slice(0, MAX_OVERRIDES).forEach(function (key) {
        var value = raw.effectOverrides[key];
        if (!key || key.length > 200 || !value || typeof value !== 'object' || Array.isArray(value)) return;
        var entry = {};
        if (typeof value.formula === 'string') {
          var text = value.formula.trim();
          if (text && text.length <= MAX_FORMULA_LENGTH) entry.formula = text;
        }
        if (typeof value.enabled === 'boolean') entry.enabled = value.enabled;
        if (value.deleted === true) entry.deleted = true;
        if (typeof value.snippet === 'string') {
          var snippet = value.snippet.trim();
          if (snippet && snippet.length <= MAX_SNIPPET_LENGTH) entry.snippet = snippet;
        }
        if (Object.keys(entry).length) overrides[key] = entry;
      });
    }
    if (Object.keys(overrides).length) out.effectOverrides = overrides;
    if (Array.isArray(raw.manualEffects)) {
      var seenIds = Object.create(null);
      var manual = [];
      raw.manualEffects.slice(0, MAX_MANUAL).forEach(function (value, index) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) return;
        var kind = value.kind === 'bonus' ? 'bonus' : value.kind === 'calc' ? 'calc' : '';
        var formula = typeof value.formula === 'string' ? value.formula.trim() : '';
        if (!kind || !formula || formula.length > MAX_FORMULA_LENGTH) return;
        var target = kind === 'bonus' && typeof value.target === 'string' ? value.target : '';
        if (kind === 'bonus' && !TARGET_KEY_RE.test(target)) return;
        var id = typeof value.id === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value.id) && value.id.length <= 120 ? value.id : '';
        if (!id || seenIds[id]) id = 'manual_' + index + '_' + manual.length;
        seenIds[id] = true;
        var row = { id: id, kind: kind, target: target, formula: formula, enabled: value.enabled !== false };
        var label = typeof value.label === 'string' ? value.label.trim().slice(0, 40) : '';
        if (label) row.label = label;
        manual.push(row);
      });
      if (manual.length) out.manualEffects = manual;
    }
    if (typeof raw.linkageTargets === 'string') {
      var linkageTargets = raw.linkageTargets.trim();
      if (linkageTargets && linkageTargets.length <= 300) out.linkageTargets = linkageTargets;
    }
    if (Array.isArray(raw.mutedLinkages)) {
      var seenLinkages = Object.create(null);
      var mutedLinkages = [];
      raw.mutedLinkages.forEach(function (value) {
        if (typeof value !== 'string') return;
        var item = value.trim();
        if (!item || item.length > 160 || seenLinkages[item]) return;
        seenLinkages[item] = true;
        if (mutedLinkages.length < 80) mutedLinkages.push(item);
      });
      if (mutedLinkages.length) out.mutedLinkages = mutedLinkages;
    }
    return out;
  }

  return {
    DEFAULT_PROFESSIONS: DEFAULT_PROFESSIONS,
    detectProfession: detectProfession,
    parseSkillText: parseSkillText,
    emptySkillFields: emptySkillFields,
    scanSkillEffects: scanSkillEffects,
    resolveSkillEffects: resolveSkillEffects,
    collectSkillBonuses: collectSkillBonuses,
    normalizeEffectState: normalizeEffectState,
    bonusTargetOptions: bonusTargetOptions,
    targetLabel: targetLabel,
    extraNamesFor: extraNamesFor,
  };
});
