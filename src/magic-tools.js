/* Mage-specific quality-of-life helpers.
 * Pure functions shared by the browser app, the build and Node tests:
 *   - parse a pasted marker text into intro and individual effect records;
 *   - match data-only marker effect reminders to spell tags / names;
 *   - recover the consumed half of a pool on a short rest.
 * The pasted-spell parser itself lives in skill-tools.js, which serves every
 * profession; parseMageSpellText keeps its name and result shape for callers.
 * No dice, checks or arbitrary natural-language effects are executed here.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.SHIXI_MAGIC_TOOLS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var MAGE_FIELD_KEYS = ['特征', '施法时间', '施法距离', '其他条件', '释放难度', '持续时间', '效果', '相关法术&备注'];
  var ENHANCEMENT_KINDS = ['grant', 'feature', 'casting'];
  var ENHANCEMENT_LABELS = { grant: '给魔法的效果', feature: '加强特定特征的法术', casting: '影响施法本身的效果' };

  function emptyMageFields() {
    var fields = {};
    MAGE_FIELD_KEYS.forEach(function (key) { fields[key] = ''; });
    return fields;
  }

  function cleanLine(line) {
    return String(line == null ? '' : line).replace(/\r/g, '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  }

  /** Remove decorative brackets around a label, e.g. 〖相关法术〗 → 相关法术. */
  function bareLabel(label) {
    return String(label || '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
      .replace(/^[〖【\[〔（(]+/, '').replace(/[〗】\]〕）)]+$/, '').trim();
  }

  function stripOuterBrackets(text) {
    var value = cleanLine(text);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']'], ['《', '》']];
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < pairs.length; i += 1) {
        var open = pairs[i][0], close = pairs[i][1];
        if (value.length > 2 && value.charAt(0) === open && value.charAt(value.length - 1) === close) {
          value = value.slice(1, -1).trim();
          changed = true;
        }
      }
    }
    return value;
  }

  /**
   * Parse one pasted mage spell into the eight canonical columns. Recognises the
   * official copy format (【名称】、特征行、施法时间/距离/其他条件/释放难度/持续时间、
   * 效果、〖相关法术〗) and the variants found in personal logs (施法难度、施放难度、
   * 前提条件、PS/备注). Returns canonical fields and only warnings; it never
   * silently discards input. The work is done by the shared skill-text parser.
   */
  function parseMageSpellText(raw) {
    var tools = (root && root.SHIXI_SKILL_TOOLS) || (typeof require === 'function' ? require('./skill-tools.js') : null);
    if (!tools || typeof tools.parseSkillText !== 'function') {
      return { name: '', fields: emptyMageFields(), warnings: ['技能原文解析模块没有加载，无法解析。'], raw: String(raw == null ? '' : raw) };
    }
    var parsed = tools.parseSkillText(raw, 'mofa');
    return { name: parsed.name, fields: parsed.fields, warnings: parsed.warnings, raw: parsed.raw };
  }

  function normalizeSpellName(name) {
    var value = String(name == null ? '' : name).replace(/[\s\u3000]+/g, '').trim();
    value = stripOuterBrackets(value);
    return value.replace(/^[「『“"']+|[」』”"']+$/g, '').trim();
  }

  function baseSpellName(name) {
    return normalizeSpellName(name).replace(/[（(][^（）()]*[）)]$/g, '').trim();
  }

  function splitEnhancementTargets(target) {
    return Array.from(new Set(String(target == null ? '' : target).split(/[,，、;；\n]+/).map(function (part) { return part.trim(); }).filter(Boolean)));
  }

  function spellTags(spell) {
    if (!spell) return [];
    var fields = spell.fields && typeof spell.fields === 'object' ? spell.fields : spell;
    var text = typeof fields['特征'] === 'string' ? fields['特征'] : (Array.isArray(spell.tags) ? spell.tags.join('、') : String(spell.tags || ''));
    return Array.from(new Set(text.split(/[,，、;；\n]+/).map(function (part) { return part.trim(); }).filter(Boolean)));
  }

  /** Canonical effect kinds; legacy tag/spell records migrate to feature matching. Unknown/blank asks the player to choose. */
  function normalizeEnhancementKind(kind) {
    if (kind === 'grant' || kind === 'feature' || kind === 'casting') return kind;
    if (kind === 'tag' || kind === 'spell') return 'feature';
    return '';
  }

  /**
   * Whether a "加强特定特征的法术" effect applies to this spell. The same
   * target list is searched against both the spell's feature tags AND its name:
   * naming a spell is simply a special case of naming a target. Outer brackets
   * and a trailing alias parenthesis on spell names are ignored.
   * grant effects are only shown on the spells their own marker gives; casting
   * effects are shown next to every spell by the UI.
   */
  function enhancementMatchesSpell(enhancement, spell) {
    if (!enhancement || !spell) return false;
    if (normalizeEnhancementKind(enhancement.kind) !== 'feature') return false;
    var targets = splitEnhancementTargets(enhancement.target);
    if (!targets.length) return false;
    var tags = spellTags(spell).map(function (tag) { return tag.toLowerCase(); });
    var full = normalizeSpellName(spell.name).toLowerCase();
    var base = baseSpellName(spell.name).toLowerCase();
    return targets.some(function (target) {
      var needle = normalizeSpellName(target).toLowerCase();
      if (!needle) return false;
      if (full && (needle === full || needle.indexOf(full) >= 0 || full.indexOf(needle) >= 0)) return true;
      if (base && (needle === base || needle.indexOf(base) >= 0 || base.indexOf(needle) >= 0)) return true;
      return tags.some(function (tag) { return tag === needle || tag.indexOf(needle) >= 0 || needle.indexOf(tag) >= 0; });
    });
  }

  function makeDraftId(prefix) {
    draftMarkerSeq += 1;
    return prefix + '_' + draftMarkerSeq.toString(36);
  }
  var draftMarkerSeq = 0;
  var MARKER_HEADING_META = {
    '品质': 'quality', '质量': 'quality', '类型': 'type', '类别': 'type',
    '简介': 'description', '描述': 'description', '背景': 'description',
    '效果': 'effects', '放置效果': 'effects', '放置后效果': 'effects', '标志物效果': 'effects', '持有者效果': 'effects', '持有后效果': 'effects',
  };

  function parseMarkerHeading(line) {
    var text = cleanLine(line);
    if (!text) return null;
    var effectNumber = text.match(/^效果\s*\d+\s*[:：]\s*(.*)$/);
    if (effectNumber) return { field: 'effects', rest: effectNumber[1] || '', numberedHeading: true };
    var match = text.match(/^([^：:]{1,12}?)\s*[:：]\s*(.*)$/);
    if (!match) return null;
    var label = bareLabel(match[1]);
    var field = MARKER_HEADING_META[label];
    if (!field) return null;
    return { field: field, rest: cleanLine(match[2] || '') };
  }

  function isNumberedEffectLine(line) {
    return /^(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*[.、．)）]\s*(.*)$/.exec(cleanLine(line));
  }

  function isBulletEffectLine(line) {
    return /^[•·▪●]\s*(.*)$/.exec(cleanLine(line));
  }

  function isTrailingMarkerProse(line) {
    var text = cleanLine(line);
    return /^(?:——|—{2,}|PS\b|ps\b|Ps\b|（PS|\(PS|【备注|备注\s*[:：]|附注\s*[:：]|注\s*[:：]|[“”"「『])/.test(text);
  }

  function looksLikeSpellDefinitionAhead(lines, at) {
    var seen = 0;
    for (var k = at; k < lines.length && seen < 7; k += 1) {
      var line = cleanLine(lines[k]);
      if (!line) continue;
      seen += 1;
      if (/^(?:施法时间|施法距离|其他条件|前提条件|释放难度|施法难度|施放难度|持续时间)\s*[:：]/.test(line)) return true;
    }
    return false;
  }

  /** Split effect lines into ordered records: numbered/bulleted items or unnumbered sentence lines. */
  function splitMarkerEffectLines(lines) {
    var cleaned = (lines || []).map(cleanLine);
    var hasExplicit = cleaned.some(function (line) { return Boolean(isNumberedEffectLine(line) || isBulletEffectLine(line)); });
    var items = [];
    if (hasExplicit) {
      var current = '';
      cleaned.forEach(function (line) {
        if (!line) return;
        var m = isNumberedEffectLine(line) || isBulletEffectLine(line);
        if (m) {
          if (current.trim()) items.push(current.trim());
          current = (m[1] || '').trim();
        } else if (current) {
          current += '\n' + line;
        } else {
          current = line;
        }
      });
      if (current.trim()) items.push(current.trim());
    } else {
      var buf = '';
      cleaned.forEach(function (line) {
        if (!line) return;
        if (!buf) { buf = line; return; }
        if (/[。！？!?…][”’」』）)\]]*\s*$/.test(buf)) {
          items.push(buf.trim());
          buf = line;
        } else {
          buf += '\n' + line;
        }
      });
      if (buf.trim()) items.push(buf.trim());
    }
    return items.filter(Boolean).map(function (text) { return { kind: '', target: '', text: text }; });
  }

  function parseOneMarkerBlock(blockLines, explicitTitle) {
    var warnings = [];
    var quality = '';
    var descriptionParts = [];
    var effectLines = [];
    var state = 'description';
    var title = explicitTitle || '';
    var seenType = false;
    for (var i = 0; i < blockLines.length; i += 1) {
      var rawLine = cleanLine(blockLines[i]);
      if (i === 0 && title && cleanLine(stripOuterBrackets(rawLine)) === title) continue;
      var heading = parseMarkerHeading(rawLine);
      if (heading) {
        if (heading.field === 'quality') { quality = heading.rest; continue; }
        if (heading.field === 'type') { seenType = true; continue; }
        if (heading.field === 'description') { state = 'description'; if (heading.rest) descriptionParts.push(heading.rest); continue; }
        if (heading.field === 'effects') {
          state = 'effects';
          if (heading.rest) effectLines.push(heading.rest);
          continue;
        }
      }
      if (state === 'effects') {
        if (!rawLine) { effectLines.push(''); continue; }
        var previousBlank = effectLines.length > 0 && effectLines[effectLines.length - 1] === '';
        if (isTrailingMarkerProse(rawLine)) break;
        if (previousBlank && looksLikeSpellDefinitionAhead(blockLines, i)) break;
        effectLines.push(rawLine);
        continue;
      }
      if (/^(?:放置后|放置时|放置效果|装载后|装载时|装备后|装备时|持有后|持有此|使用此标志物)/.test(rawLine)) {
        state = 'effects';
        effectLines.push(rawLine);
        continue;
      }
      descriptionParts.push(rawLine);
    }
    var description = descriptionParts.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    var effects = splitMarkerEffectLines(effectLines);
    if (!title) warnings.push('未识别到标志物名称，请手动填写。');
    if (!description) warnings.push('未识别到简介，可手动补充；不填不影响录入。');
    if (!effects.length) warnings.push('未识别到效果条目；原文包含「放置效果：」或「放置后……」时会自动放入效果栏。');
    return { name: title, quality: quality, description: description, effects: effects, warnings: warnings };
  }

  /**
   * Parse one or more pasted marker originals. Recognises the standard
   * 「品质 / 类型：标志物 / 简介 / 放置效果 + 编号」form and personal variants
   * (no title, unlabelled intro, 放置后 sentences, numbering absent, multiple
   * markers in one paste). Each effect stays unclassified until the player
   * chooses 给魔法的效果 / 加强特定特征的法术 / 影响施法本身的效果.
   */
  function parseMarkerText(raw) {
    var source = String(raw == null ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = source.split('\n').map(cleanLine);
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    if (!lines.length) return { markers: [], warnings: ['请先粘贴标志物原文。'], raw: source };
    var starts = [];
    for (var i = 0; i < lines.length; i += 1) {
      if (!/^类型\s*[:：]\s*标志物/.test(lines[i])) continue;
      var prev = i - 1;
      while (prev >= 0 && !lines[prev]) prev -= 1;
      var start = i;
      if (prev >= 0) {
        var p = lines[prev];
        var pHeading = parseMarkerHeading(p);
        var isHeadingNotTitle = /^(?:核心标志物|普通标志物)\s*[:：]\s*$/.test(p) || Boolean(pHeading && pHeading.field !== 'quality');
        if (!isHeadingNotTitle && !/^[。！？]/.test(p)) start = prev;
        if (pHeading && pHeading.field === 'quality' && prev >= 1 && lines[prev - 1] && !parseMarkerHeading(lines[prev - 1])) start = prev - 1;
      }
      if (starts.indexOf(start) < 0) starts.push(start);
    }
    starts.sort(function (a, b) { return a - b; });
    var markers = [];
    if (starts.length) {
      starts.forEach(function (start, idx) {
        var end = idx + 1 < starts.length ? starts[idx + 1] : lines.length;
        var block = lines.slice(start, end);
        while (block.length && !block[block.length - 1]) block.pop();
        var typeAt = -1;
        for (var t = 0; t < block.length; t += 1) if (/^类型\s*[:：]\s*标志物/.test(block[t])) { typeAt = t; break; }
        var explicitTitle = '';
        for (var q = 0; q < typeAt; q += 1) {
          var candidate = block[q];
          if (!candidate || parseMarkerHeading(candidate)) continue;
          explicitTitle = stripOuterBrackets(candidate); break;
        }
        markers.push(parseOneMarkerBlock(block, explicitTitle));
      });
    } else {
      var first = lines[0];
      var single = /^[【〖\[《][^】〗\]》]+[】〗\]》]$/.test(first) && first.indexOf('：') < 0 ? stripOuterBrackets(first) : '';
      markers.push(parseOneMarkerBlock(lines, single));
    }
    markers.forEach(function (marker) {
      marker.effects.forEach(function (effect) { effect.id = makeDraftId('draft_effect'); });
    });
    return { markers: markers, warnings: [], raw: source };
  }

  function round2(value) {
    var n = Number(value);
    if (!Number.isFinite(n)) return 0;
    var rounded = Math.round((n + Number.EPSILON) * 100) / 100;
    return Object.is(rounded, -0) ? 0 : rounded;
  }

  /** Short rest: recover half of the already consumed Intelligence, never above the maximum. */
  function recoverConsumedHalf(current, max) {
    var ceiling = Math.max(0, round2(max));
    var start = Math.min(ceiling, Math.max(0, round2(current)));
    var spent = round2(ceiling - start);
    return Math.min(ceiling, round2(start + spent / 2));
  }

  return {
    MAGE_FIELD_KEYS: MAGE_FIELD_KEYS,
    ENHANCEMENT_KINDS: ENHANCEMENT_KINDS,
    ENHANCEMENT_LABELS: ENHANCEMENT_LABELS,
    emptyMageFields: emptyMageFields,
    parseMageSpellText: parseMageSpellText,
    parseMarkerText: parseMarkerText,
    normalizeSpellName: normalizeSpellName,
    splitEnhancementTargets: splitEnhancementTargets,
    spellTags: spellTags,
    normalizeEnhancementKind: normalizeEnhancementKind,
    enhancementMatchesSpell: enhancementMatchesSpell,
    recoverConsumedHalf: recoverConsumedHalf,
  };
});
