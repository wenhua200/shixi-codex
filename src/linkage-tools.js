/* General effect-linkage helpers shared by the browser card and Node tests.
 * Pure data helpers only: they collect readable reminders and formula snippets,
 * never execute prose effects, rolls or arbitrary skill rules.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.SHIXI_LINKAGE_TOOLS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var WEIGHTS = {
    grant: 100,
    manual: 80,
    marker: 70,
    classGear: 65,
    itemAuto: 50,
    trait: 45,
    customTrait: 42,
    skill: 40,
  };

  var NOISE_TARGETS = {
    '所有': true, '全部': true, '所有法术': true, '所有魔法': true, '所有技能': true,
    '所有武技': true, '所有灵术': true, '所有魂技': true, '自身': true, '自己': true,
    '该技能': true, '本技能': true, '目标': true, '技能': true, '法术': true, '魔法': true,
    '效果': true, '伤害': true, '时间': true, '范围': true, '消耗': true, '冷却': true,
    '难度': true, '法术效果': true, '技能效果': true, '预存序列': true,
  };

  var ACTION_SKILL_RE = /(?:施放|施展|使用|发动|强化|加强|增幅|联动|触发|改变|使)[^。！？\n]{0,14}[【〖《]([^】〗》]{1,32})[】〗》]/g;
  var SKILL_EFFECT_RE = /[【〖《]([^】〗》]{1,32})[】〗》][^。！？\n]{0,10}(?:获得额外效果|伤害|难度|冷却|消耗|代偿|范围|持续|时间|改变|加强|强化)/g;
  var FEATURE_RE = /(?:所有|具有|带有|拥有|含|属于|针对)?[“「『"']?([\u4e00-\u9fa5A-Za-z0-9]{1,12})[”」』"']?\s*特征(?:的)?(?:法术|魔法|技能|武技|灵术|魂技|契约|预存序列)/g;
  var SCHOOL_SUFFIX_RE = /(灵术|学派|流派|武技|魂技)/g;
  var SCHOOL_CONTEXT_RE = /(?:强化|加强|增幅|增强|提升|提高|增加|改变|额外|联动|触发|施放|施展|使用|发动|针对|所有|专属|减少|降低|缩短|延长|翻倍|加成|伤害|难度|冷却|消耗|范围|持续|效果|威力|获得|受到|进行|可以|能够)/;
  var SCHOOL_CUES = [
    '强化', '加强', '增幅', '增强', '提升', '提高', '增加', '改变', '额外',
    '使用', '施放', '施展', '发动', '联动', '触发', '针对', '所有', '具有',
    '带有', '拥有', '属于', '专属', '可以', '能够', '使得', '获得', '受到',
    '进行', '帮助', '配合',
  ];
  var PROFESSION_FIELD = {
    yineng: '学派', '异能者': '学派',
    miqi: '来源', '秘器师': '来源',
    keji: '设备需求', '科技战士': '设备需求',
  };

  function asString(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function stripTarget(value) {
    var text = asString(value).replace(/\u3000/g, ' ').trim();
    text = text.replace(/^[\s"'“”‘’「」『』【】〖〗《》\[\]]+/, '');
    text = text.replace(/[\s"'“”‘’「」『』【】〖〗《》\[\]]+$/, '');
    text = text.replace(/[【】〖〗《》「」『』“”"\[\]]/g, '').replace(/[‘’]/g, '');
    return text.replace(/\s+/g, ' ').trim();
  }

  function normalizeCompare(value) {
    return stripTarget(value).toLowerCase();
  }

  function baseName(value) {
    var name = normalizeCompare(value);
    var previous = '';
    var guard = 0;
    do {
      previous = name;
      name = name.replace(/\s*[（(][^（）()]*[）)]\s*$/, '').trim();
      guard += 1;
    } while (name && name !== previous && guard < 4);
    return name;
  }

  function combineTexts(values) {
    var out = [];
    (Array.isArray(values) ? values : [values]).forEach(function (value) {
      var text = asString(value).trim();
      if (text) out.push(text);
    });
    return out.join('\n');
  }

  /** Split a target expression into clean, unique target words. */
  function splitTargets(text) {
    var source = asString(text).replace(/\r\n?/g, '\n');
    var parts = source.split(/[,，、;；\/／\n]+/);
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < parts.length; i += 1) {
      var target = stripTarget(parts[i]);
      if (!target || seen[target]) continue;
      seen[target] = true;
      out.push(target);
    }
    return out;
  }

  function normalizeTargetList(value) {
    var out = [];
    var seen = Object.create(null);
    function addOne(entry) {
      if (Array.isArray(entry)) {
        entry.forEach(addOne);
        return;
      }
      splitTargets(entry).forEach(function (target) {
        if (!target || seen[target]) return;
        seen[target] = true;
        out.push(target);
      });
    }
    addOne(value);
    return out;
  }

  function isNoiseTarget(target) {
    return NOISE_TARGETS[normalizeCompare(target)] === true;
  }

  function trimSchoolLeft(left) {
    var value = left;
    for (var pass = 0; pass < 2; pass += 1) {
      var cut = 0;
      for (var i = 0; i < SCHOOL_CUES.length; i += 1) {
        var cue = SCHOOL_CUES[i];
        var at = value.lastIndexOf(cue);
        if (at >= 0) {
          var end = at + cue.length;
          if (end > cut) cut = end;
        }
      }
      if (!cut) break;
      value = value.slice(cut);
    }
    var particle = value.match(/^(?:的|对|使|让|用|将|把|被|给|和|与|及|或)(.+)$/);
    if (particle && particle[1].length >= 2) value = particle[1];
    return value;
  }

  function scanSchoolTargets(source, add) {
    SCHOOL_SUFFIX_RE.lastIndex = 0;
    var match;
    var boundary = /[，,。.!！？?；;\n：:]/;
    while ((match = SCHOOL_SUFFIX_RE.exec(source))) {
      var suffix = match[1];
      var suffixStart = match.index;
      var suffixEnd = suffixStart + suffix.length;
      var clauseStart = suffixStart;
      while (clauseStart > 0 && !boundary.test(source.charAt(clauseStart - 1))) clauseStart -= 1;
      var clauseEnd = suffixEnd;
      while (clauseEnd < source.length && !boundary.test(source.charAt(clauseEnd))) clauseEnd += 1;
      var clause = source.slice(clauseStart, clauseEnd);
      if (!SCHOOL_CONTEXT_RE.test(clause)) continue;
      var leftStart = suffixStart;
      while (leftStart > clauseStart && suffixStart - leftStart < 10) {
        if (!/[\u4e00-\u9fa5A-Za-z0-9]/.test(source.charAt(leftStart - 1))) break;
        leftStart -= 1;
      }
      var left = source.slice(leftStart, suffixStart);
      if (!left) continue;
      left = trimSchoolLeft(left);
      if (!left) continue;
      var candidate = left + suffix;
      if (!/^[\u4e00-\u9fa5]{2,12}$/.test(candidate)) continue;
      add(candidate, suffixStart - left.length);
    }
  }

  /**
   * Conservatively extract linkage target words from an item/trait/passive text.
   * Only explicit bracket references in an action/change context, explicit
   * "X特征的法术" wording, and school/category names in an enhancement context
   * are accepted; the source's own name is ignored.
   */
  function extractAutoTargets(text, ownName) {
    var source = asString(text).replace(/\r\n?/g, '\n');
    if (!source.trim()) return [];
    var ownFull = normalizeCompare(ownName);
    var ownBase = ownName ? baseName(ownName) : '';
    var found = [];
    var seen = Object.create(null);

    function add(raw, index) {
      var target = stripTarget(raw);
      if (!target || target.length > 32) return;
      var key = normalizeCompare(target);
      if (!key || seen[key] || isNoiseTarget(target)) return;
      if (ownFull || ownBase) {
        var targetBase = baseName(target);
        if ((ownFull && key === ownFull) || (ownBase && targetBase === ownBase)) return;
      }
      seen[key] = true;
      found.push({
        target: target,
        index: typeof index === 'number' && index >= 0 ? index : source.length,
      });
    }

    function scanRegex(re, groupIndex) {
      re.lastIndex = 0;
      var match;
      while ((match = re.exec(source))) {
        var raw = match[groupIndex];
        var offset = match[0].indexOf(raw);
        add(raw, match.index + (offset >= 0 ? offset : 0));
        if (!match[0].length) re.lastIndex += 1;
      }
    }

    scanRegex(ACTION_SKILL_RE, 1);
    scanRegex(SKILL_EFFECT_RE, 1);
    scanRegex(FEATURE_RE, 1);
    scanSchoolTargets(source, add);

    found.sort(function (left, right) { return left.index - right.index; });
    var out = [];
    var outSeen = Object.create(null);
    found.forEach(function (item) {
      var key = normalizeCompare(item.target);
      if (!key || outSeen[key]) return;
      outSeen[key] = true;
      out.push(item.target);
    });
    return out;
  }

  /** Extract up to three compact, high-signal reminder badges from effect prose. */
  function extractHighlightBadges(text) {
    var source = asString(text).replace(/\s+/g, ' ').trim();
    if (!source) return [];
    var candidates = [];
    var sequence = 0;

    function push(badge, index) {
      if (!badge) return;
      candidates.push({ badge: badge, index: typeof index === 'number' ? index : 0, order: sequence });
      sequence += 1;
    }

    var difficultyRe = /(释放|施法|施放)难度\s*(?:([+＋\-－—−])\s*(\d+)|(降低|减少|下降)\s*(\d+)|(提高|增加|上升|提升)\s*(\d+))/g;
    var match;
    while ((match = difficultyRe.exec(source))) {
      var sign = match[2]
        ? (match[2] === '+' || match[2] === '＋' ? '+' : '-')
        : (match[4] ? '-' : '+');
      var number = match[3] || match[5] || match[7];
      if (number) push(match[1] + '难度 ' + sign + number, match.index);
    }

    var simple = [
      { badge: '护盾', re: /护盾/g },
      { badge: '免伤', re: /免伤|免疫伤害|伤害免疫/g },
      { badge: '奖励骰', re: /奖励骰/g },
      {
        badge: '额外伤害',
        re: /额外伤害|额外造成[^。！？；;\n]{0,18}伤害|额外[^。！？；;\n]{0,8}伤害|追加[^。！？；;\n]{0,12}伤害/g,
      },
      { badge: '冷却缩短', re: /冷却(?:时间)?\s*(?:缩短|减少|降低|下降|[-－—−]\s*\d+)|缩短[^。！？；;\n]{0,8}冷却/g },
      { badge: '消耗降低', re: /消耗\s*(?:降低|减少|下降|[-－—−]\s*\d+)|降低[^。！？；;\n]{0,10}消耗/g },
    ];
    simple.forEach(function (rule) {
      rule.re.lastIndex = 0;
      var hit;
      while ((hit = rule.re.exec(source))) {
        push(rule.badge, hit.index);
        if (!hit[0].length) rule.re.lastIndex += 1;
      }
    });

    candidates.sort(function (left, right) {
      return left.index - right.index || left.order - right.order;
    });
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < candidates.length && out.length < 3; i += 1) {
      if (seen[candidates[i].badge]) continue;
      seen[candidates[i].badge] = true;
      out.push(candidates[i].badge);
    }
    return out;
  }

  var MECHANIC_SIGNAL_RE = /\d|[dD]\d|施法难度|释放难度|难度|奖励骰|惩罚骰|伤害|治疗|护盾|护甲|抗性|减伤|增伤|击退|无视|豁免|免疫|命中|恢复|回复|消耗|降低|提高|提升|增加|减少|额外|造成|获得|赋予|附加|解除|清除|反制|必定|无法|改为|变为/;

  /** True when a sentence carries a numeric, dice or mechanic keyword signal rather than pure flavor. */
  function hasMechanicSignal(sentence) {
    return MECHANIC_SIGNAL_RE.test(asString(sentence));
  }

  /**
   * One-line summary: drop a leading 【title】： label, then keep the first sentence.
   * When the first sentence is pure flavor and a later sentence carries a mechanic
   * signal, summarize that first mechanic sentence instead.
   */
  function makeLinkageSummary(text, maxLen) {
    var limit = typeof maxLen === 'number' && Number.isFinite(maxLen) && maxLen > 0 ? Math.floor(maxLen) : 46;
    if (limit < 1) limit = 1;
    var source = asString(text).replace(/\r\n?/g, '\n').trim();
    if (!source) return '';
    var headingRe = /^(?:[【〖《\[][^】〗》\]\n]{1,40}[】〗》\]]\s*[:：]\s*)/;
    var guard = 0;
    while (headingRe.test(source) && guard < 5) {
      source = source.replace(headingRe, '').trim();
      guard += 1;
    }
    source = source.replace(/^(?:\d{1,3}[.、．)）]\s*|[（(]\d{1,3}[)）]\s*|[-*•·]\s*)/, '');
    source = source.replace(/[ \t\u3000]+/g, ' ').replace(/ *\n+ */g, ' ').trim();
    if (!source) return '';
    var sentences = source.split(/[。！？!?]+/).map(function (sentence) { return sentence.trim(); }).filter(function (sentence) { return sentence.length > 0; });
    var first = sentences.length ? sentences[0] : source;
    if (!hasMechanicSignal(first)) {
      for (var i = 1; i < sentences.length; i += 1) {
        if (hasMechanicSignal(sentences[i])) { first = sentences[i]; break; }
      }
    }
    first = first.trim().replace(/[，,、；;：:。.!！?？\s]+$/, '');
    if (!first) first = source.trim();
    if (first.length > limit) {
      if (limit <= 1) return '…'.slice(0, limit);
      first = first.slice(0, limit - 1).replace(/[，,、；;：:\s]+$/, '') + '…';
    }
    return first;
  }

  function splitTagValue(value) {
    var out = [];
    var seen = Object.create(null);
    function addOne(entry) {
      if (Array.isArray(entry)) {
        entry.forEach(addOne);
        return;
      }
      asString(entry).split(/[,，、;；\n]+/).forEach(function (part) {
        var tag = stripTarget(part);
        if (!tag || seen[tag]) return;
        seen[tag] = true;
        out.push(tag);
      });
    }
    addOne(value);
    return out;
  }

  function getFieldValue(skill, key) {
    if (!skill || typeof skill !== 'object' || !key) return '';
    var fields = skill.fields;
    if (fields && typeof fields === 'object') {
      if (Array.isArray(fields)) {
        for (var i = 0; i < fields.length; i += 1) {
          var row = fields[i];
          if (row && typeof row === 'object' && asString(row.key) === key) {
            return Array.isArray(row.value) ? row.value.join('、') : asString(row.value);
          }
        }
      } else if (fields[key] !== null && fields[key] !== undefined) {
        return Array.isArray(fields[key]) ? fields[key].join('、') : asString(fields[key]);
      }
    }
    if (skill[key] !== null && skill[key] !== undefined && typeof skill[key] !== 'object') {
      return asString(skill[key]);
    }
    return '';
  }

  function skillTagsForMatch(skill) {
    var out = [];
    var seen = Object.create(null);
    function add(tags) {
      tags.forEach(function (tag) {
        var key = normalizeCompare(tag);
        if (!key || seen[key]) return;
        seen[key] = true;
        out.push(tag);
      });
    }
    if (skill && typeof skill === 'object') {
      add(splitTagValue(getFieldValue(skill, '特征')));
      add(splitTagValue(skill.tags));
    }
    return out;
  }

  function professionFieldFor(skill, options) {
    var candidates = [
      skill && skill.professionCode,
      skill && skill.profession,
      options && options.professionCode,
      options && options.profession,
    ];
    for (var i = 0; i < candidates.length; i += 1) {
      var key = asString(candidates[i]).trim();
      if (key && PROFESSION_FIELD[key]) return PROFESSION_FIELD[key];
    }
    if (getFieldValue(skill, '学派')) return '学派';
    if (getFieldValue(skill, '来源')) return '来源';
    if (getFieldValue(skill, '设备需求')) return '设备需求';
    return '';
  }

  function addKnownName(set, name) {
    var full = normalizeCompare(name);
    if (!full) return;
    set.add(full);
    var base = baseName(name);
    if (base) set.add(base);
  }

  function addKnownFrom(value, set, depth) {
    if (value === null || value === undefined || depth > 3) return;
    if (typeof value === 'string') {
      splitTargets(value).forEach(function (name) { addKnownName(set, name); });
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(function (entry) { addKnownFrom(entry, set, depth + 1); });
      return;
    }
    if (typeof value !== 'object') return;
    if (typeof value.name === 'string' && value.name.trim()) addKnownName(set, value.name);
    if (value.skills) addKnownFrom(value.skills, set, depth + 1);
    if (!value.name && !value.skills) {
      Object.keys(value).forEach(function (key) {
        if (value[key] && typeof value[key] === 'object') addKnownFrom(value[key], set, depth + 1);
      });
    }
  }

  function collectKnownSkillNames(options) {
    if (options && options._knownSkillNames && typeof options._knownSkillNames.has === 'function') {
      return options._knownSkillNames;
    }
    var names = new Set();
    if (!options || typeof options !== 'object') return names;
    ['catalog', 'skillCatalog', 'allSkills', 'skills', 'skillNames', 'knownSkillNames', 'allSkillNames'].forEach(function (key) {
      if (options[key]) addKnownFrom(options[key], names, 0);
    });
    return names;
  }

  function looksLikeAnotherSkillName(needle) {
    if (!needle || needle.length < 3 || needle.length > 4) return false;
    return /(?:术|诀|功|技|法|斩|击|剑|刀|枪|弓|拳|掌|腿|步|阵|符|咒|经|典|波|炮|弹|雷|爆)$/.test(needle);
  }

  /** Positive-only target match against one skill. Never tests needle.includes(tag). */
  function matchesTargetSkill(targets, targetSkill, options) {
    if (!targetSkill || typeof targetSkill !== 'object') return false;
    var list = normalizeTargetList(targets);
    if (!list.length) return false;
    var opts = options && typeof options === 'object' ? options : {};
    var full = normalizeCompare(targetSkill.name);
    var base = baseName(targetSkill.name);
    var tags = skillTagsForMatch(targetSkill).map(normalizeCompare);
    var fieldName = professionFieldFor(targetSkill, opts);
    var fieldValue = fieldName ? normalizeCompare(getFieldValue(targetSkill, fieldName)) : '';
    var known = collectKnownSkillNames(opts);

    for (var i = 0; i < list.length; i += 1) {
      var needle = normalizeCompare(list[i]);
      if (!needle) continue;
      if (full && (needle === full || needle === base)) return true;
      // An alias/variant whose full name starts with the exact needle + parenthesis.
      if (full && (full.indexOf(needle + '（') === 0 || full.indexOf(needle + '(') === 0)) return true;
      if (full && needle.length <= 4 && full.indexOf(needle) >= 0) {
        var anotherName = known.has(needle) && needle !== full && needle !== base;
        if (!anotherName && !looksLikeAnotherSkillName(needle)) return true;
      }
      for (var t = 0; t < tags.length; t += 1) {
        if (tags[t] === needle || tags[t].indexOf(needle) >= 0) return true;
      }
      if (fieldValue && (fieldValue === needle || fieldValue.indexOf(needle) >= 0)) return true;
    }
    return false;
  }

  function markerFeatureTargetMatches(targetValue, skill) {
    if (!skill) return false;
    var needle = normalizeCompare(targetValue);
    if (!needle) return false;
    var full = normalizeCompare(skill.name);
    var base = baseName(skill.name);
    if (full && (needle === full || full.indexOf(needle) >= 0)) return true;
    if (base && (needle === base || base.indexOf(needle) >= 0)) return true;
    var tags = skillTagsForMatch(skill).map(normalizeCompare);
    return tags.some(function (tag) { return tag === needle || tag.indexOf(needle) >= 0; });
  }

  function markerTargetMatches(enhancement, targetValue, skill, magicTools) {
    if (!skill) return false;
    if (magicTools && typeof magicTools.enhancementMatchesSpell === 'function') {
      try {
        return Boolean(magicTools.enhancementMatchesSpell({
          id: enhancement && enhancement.id,
          kind: 'feature',
          target: targetValue,
          effect: enhancement && enhancement.effect,
        }, skill));
      } catch (error) {
        // Fall through to the local positive-only matcher.
      }
    }
    return markerFeatureTargetMatches(targetValue, skill);
  }

  function enhancementKind(enhancement, magicTools) {
    if (!enhancement) return '';
    if (magicTools && typeof magicTools.normalizeEnhancementKind === 'function') {
      try {
        var normalized = magicTools.normalizeEnhancementKind(enhancement.kind);
        if (normalized) return normalized;
      } catch (error) {
        // Fall through to the local mapping.
      }
    }
    if (enhancement.kind === 'grant' || enhancement.kind === 'feature' || enhancement.kind === 'casting') {
      return enhancement.kind;
    }
    if (enhancement.kind === 'tag' || enhancement.kind === 'spell') return 'feature';
    return '';
  }

  function grantMatchesMarker(grantEntry, marker, markerKind) {
    if (!grantEntry || !marker) return false;
    var markerId = marker.id !== null && marker.id !== undefined ? asString(marker.id).trim() : '';
    var markerName = normalizeCompare(marker.name);
    if (typeof grantEntry === 'string') {
      return Boolean((markerId && grantEntry.trim() === markerId) || (markerName && normalizeCompare(grantEntry) === markerName));
    }
    if (typeof grantEntry !== 'object') return false;
    var by = grantEntry.grantedBy || grantEntry.grant || grantEntry.owner || null;
    if (by && typeof by === 'object') {
      // 统一数据模型：skill.grantedBy = { kind: 'base' } | { kind: 'core'|'marker', markerId }
      if (by.kind === 'base') return false;
      if (by.kind === 'marker') {
        if (by.markerId !== null && by.markerId !== undefined) {
          return markerKind === 'marker' && markerId !== '' && asString(by.markerId).trim() === markerId;
        }
        // 旧 fixture 兼容：{ kind: 'marker', id, name }
        if (markerId && by.id !== null && by.id !== undefined && asString(by.id) === markerId) return true;
        if (markerName && by.name && normalizeCompare(by.name) === markerName) return true;
        return false;
      }
      if (by.kind === 'core') {
        if (markerKind !== 'core') return false;
        if (by.markerId !== null && by.markerId !== undefined && asString(by.markerId).trim() !== '') {
          return asString(by.markerId).trim() === markerId;
        }
        if (markerId && by.id !== null && by.id !== undefined) return asString(by.id) === markerId;
        if (markerName && by.name) return normalizeCompare(by.name) === markerName;
        return true;
      }
      // 旧 fixture 兼容：{ kind, id, name } 或仅 { kind }
      if (markerId && by.id !== null && by.id !== undefined && asString(by.id) === markerId) return true;
      if (markerName && by.name && normalizeCompare(by.name) === markerName) return true;
      if (by.kind && markerKind && by.kind === markerKind && by.id === undefined && by.name === undefined) return true;
    } else if (typeof by === 'string' && markerId && by.trim() === markerId) {
      return true;
    }
    var direct = [
      grantEntry.markerId, grantEntry.ownerId, grantEntry.grantedById,
      grantEntry.sourceId, grantEntry.grantOwnerId,
    ];
    for (var i = 0; i < direct.length; i += 1) {
      if (markerId && direct[i] !== null && direct[i] !== undefined && asString(direct[i]) === markerId) return true;
    }
    if (grantEntry.kind && (grantEntry.kind === 'marker' || grantEntry.kind === 'core' || grantEntry.kind === 'base')) {
      if (markerId && grantEntry.id !== null && grantEntry.id !== undefined && asString(grantEntry.id) === markerId) return true;
      if (markerName && grantEntry.name && normalizeCompare(grantEntry.name) === markerName) return true;
    }
    return false;
  }

  function flattenAutoFeatures(groups) {
    var out = [];
    var seen = Object.create(null);
    function visit(value, group, depth) {
      if (value === null || value === undefined || depth > 4) return;
      if (Array.isArray(value)) {
        value.forEach(function (entry) { visit(entry, group, depth + 1); });
        return;
      }
      if (typeof value !== 'object') return;
      if (Array.isArray(value.features)) {
        visit(value.features, value.key || value.title || value.name || group, depth + 1);
        return;
      }
      if (value.features && typeof value.features === 'object') {
        visit(value.features, value.key || value.title || value.name || group, depth + 1);
        return;
      }
      if (typeof value.effect === 'string' || typeof value.description === 'string' || typeof value.name === 'string') {
        var id = value.id !== null && value.id !== undefined && asString(value.id).trim()
          ? asString(value.id).trim()
          : 'auto_' + out.length;
        var key = normalizeCompare(id) || id;
        if (seen[key]) return;
        seen[key] = true;
        out.push({ feature: value, group: group || '', index: out.length, id: id });
        return;
      }
      Object.keys(value).forEach(function (key) {
        var child = value[key];
        if (child && typeof child === 'object') visit(child, key, depth + 1);
      });
    }
    visit(groups, '', 0);
    return out;
  }

  function makeMutedSet(value) {
    var set = new Set();
    if (value === null || value === undefined) return set;
    if (typeof value === 'string') {
      var single = value.trim();
      if (single) set.add(single);
      return set;
    }
    if (typeof value.forEach === 'function') {
      value.forEach(function (id) {
        if (id === null || id === undefined) return;
        var clean = asString(id).trim();
        if (clean) set.add(clean);
      });
    }
    return set;
  }

  function scanExpressions(diceTools, effectText, context) {
    if (!effectText || !diceTools || typeof diceTools.scanTextExpressions !== 'function') return [];
    var result;
    try {
      if (diceTools.scanTextExpressions.length >= 4) {
        result = diceTools.scanTextExpressions(effectText, context.catalog, context.formulaTools, context.values, context.extraNames);
      } else {
        result = diceTools.scanTextExpressions(effectText, context);
      }
    } catch (error) {
      try {
        result = diceTools.scanTextExpressions(effectText);
      } catch (ignored) {
        return [];
      }
    }
    if (Array.isArray(result)) return result.slice();
    if (result && Array.isArray(result.expressions)) return result.expressions.slice();
    return [];
  }

  function copyOptions(options) {
    var out = {};
    if (options && typeof options === 'object') {
      Object.keys(options).forEach(function (key) { out[key] = options[key]; });
    }
    return out;
  }

  function finalizeEntry(data, context) {
    var effectText = asString(data.effectText).trim();
    var id = asString(data.id).trim();
    var autoSum = makeLinkageSummary(effectText);
    var customMap = context && context.customSummaries && typeof context.customSummaries === 'object' ? context.customSummaries : null;
    var customSum = customMap && typeof customMap[id] === 'string' && customMap[id].trim() ? customMap[id].trim() : '';
    var entry = {
      id: id,
      scope: data.scope === 'global' || data.scope === 'grant' ? data.scope : 'specific',
      sourceType: asString(data.sourceType),
      sourceBadge: asString(data.sourceBadge),
      ownerId: asString(data.ownerId),
      ownerName: asString(data.ownerName),
      effectText: effectText,
      targets: normalizeTargetList(data.targets),
      matchedTargets: normalizeTargetList(data.matchedTargets),
      summary: customSum || autoSum,
      autoSummary: autoSum,
      summaryCustomized: Boolean(customSum),
      badges: extractHighlightBadges(effectText),
      expressions: [],
      matchOrigin: data.matchOrigin === 'manual' ? 'manual' : 'auto',
      muted: false,
    };
    entry.expressions = scanExpressions(context.diceTools, effectText, {
      formulaTools: context.formulaTools,
      catalog: context.catalog,
      values: context.values,
      character: context.character,
      targetSkill: context.targetSkill,
    });
    return entry;
  }

  /**
   * Collect every currently relevant linkage reminder for one target skill.
   * Muted entries stay in the result with muted:true so the caller can show
   * counts and offer a one-click restore; activeCount excludes them.
   */
  function collectSkillLinkages(character, targetSkill, options) {
    var opts = options && typeof options === 'object' ? options : {};
    var c = character && typeof character === 'object' ? character : {};
    var target = targetSkill && typeof targetSkill === 'object' ? targetSkill : {};
    var matchOptions = copyOptions(opts);
    matchOptions._knownSkillNames = collectKnownSkillNames(opts);
    var customMap = (opts.linkageSummaries && typeof opts.linkageSummaries === 'object' ? opts.linkageSummaries : null) || (c.linkageSummaries && typeof c.linkageSummaries === 'object' ? c.linkageSummaries : null) || null;
    var context = {
      autoFeatureGroups: opts.autoFeatureGroups,
      magicTools: opts.magicTools,
      diceTools: opts.diceTools,
      formulaTools: opts.formulaTools,
      catalog: opts.catalog,
      values: opts.values,
      mutedIds: opts.mutedIds,
      grantEntry: opts.grantEntry,
      character: c,
      targetSkill: target,
      customSummaries: customMap,
    };
    var records = [];
    var mutedSet = makeMutedSet(opts.mutedIds);

    function addEntry(data, weight) {
      if (!data || !data.id) return;
      var entry = finalizeEntry(data, context);
      records.push({ entry: entry, weight: weight, order: records.length });
    }

    function filterMatches(targets) {
      var matched = [];
      for (var i = 0; i < targets.length; i += 1) {
        if (matchesTargetSkill([targets[i]], target, matchOptions)) matched.push(targets[i]);
      }
      return matched;
    }

    function resolveTargets(explicitTargets, autoTexts, ownName) {
      var explicit = normalizeTargetList(explicitTargets);
      var targets = explicit.length ? explicit : extractAutoTargets(combineTexts(autoTexts), ownName);
      return {
        explicit: explicit.length > 0,
        targets: targets,
        matched: filterMatches(targets),
      };
    }

    function fallbackEffect(effectText, matchedTargets) {
      return effectText || (matchedTargets.length ? '联动目标：' + matchedTargets.join('、') : '');
    }

    // 1. Mage markers: core + mounted ordinary markers.
    var settings = c.skillSettings && typeof c.skillSettings === 'object' ? c.skillSettings : {};
    var magicTools = opts.magicTools && typeof opts.magicTools === 'object' ? opts.magicTools : null;
    // 统一模型：目标技能自身带 grantedBy 时自动作为 grant 归属匹配依据（无需手动传 opts.grantEntry）。
    var grantMatcher = opts.grantEntry || (target && target.grantedBy ? target : null);
    var mounted = [];
    if (settings.magicCore && typeof settings.magicCore === 'object' && !Array.isArray(settings.magicCore)) {
      mounted.push({ marker: settings.magicCore, kind: 'core' });
    }
    if (Array.isArray(settings.magicMarkers)) {
      settings.magicMarkers.forEach(function (marker) {
        if (marker && typeof marker === 'object' && !Array.isArray(marker) && marker.equipped !== false) {
          mounted.push({ marker: marker, kind: 'marker' });
        }
      });
    }
    mounted.forEach(function (wrapper) {
      var marker = wrapper.marker;
      var markerId = marker.id !== null && marker.id !== undefined && asString(marker.id).trim()
        ? asString(marker.id).trim()
        : (wrapper.kind === 'core' ? 'core' : 'marker');
      var ownerName = asString(marker.name).trim() || (wrapper.kind === 'core' ? '核心标志物' : '未命名标志物');
      var enhancements = Array.isArray(marker.enhancements) ? marker.enhancements : [];
      enhancements.forEach(function (enhancement, index) {
        if (!enhancement || typeof enhancement !== 'object') return;
        var kind = enhancementKind(enhancement, magicTools);
        if (!kind) return;
        var enhId = enhancement.id !== null && enhancement.id !== undefined && asString(enhancement.id).trim()
          ? asString(enhancement.id).trim()
          : 'enh_' + index;
        var id = 'marker:' + markerId + ':' + enhId;
        var targets = normalizeTargetList(enhancement.target);
        var effectText = asString(enhancement.effect).trim() || asString(enhancement.target).trim();
        if (kind === 'feature') {
          var matched = [];
          for (var t = 0; t < targets.length; t += 1) {
            if (markerTargetMatches(enhancement, targets[t], target, magicTools)) matched.push(targets[t]);
          }
          if (!matched.length) return;
          addEntry({
            id: id, scope: 'specific', sourceType: 'marker', sourceBadge: '标志物',
            ownerId: markerId, ownerName: ownerName, effectText: effectText,
            targets: targets, matchedTargets: matched, matchOrigin: 'auto',
          }, WEIGHTS.marker);
        } else if (kind === 'casting') {
          if (!effectText && !targets.length) return;
          addEntry({
            id: id, scope: 'global', sourceType: 'marker', sourceBadge: '施法提醒',
            ownerId: markerId, ownerName: ownerName, effectText: effectText,
            targets: targets, matchedTargets: [], matchOrigin: 'auto',
          }, WEIGHTS.marker);
        } else if (kind === 'grant') {
          if (!grantMatchesMarker(grantMatcher, marker, wrapper.kind)) return;
          addEntry({
            id: id, scope: 'grant', sourceType: 'grant', sourceBadge: '标志物给予',
            ownerId: markerId, ownerName: ownerName, effectText: effectText,
            targets: targets, matchedTargets: targets, matchOrigin: 'auto',
          }, WEIGHTS.grant);
        }
      });
    });

    // 2. Profession core gear.
    var classGear = c.classGear && typeof c.classGear === 'object' ? c.classGear : {};
    var armor = classGear.powerArmor;
    if (armor && typeof armor === 'object') {
      var armorTargets = normalizeTargetList(armor.boostedSkills);
      if (armorTargets.length) {
        var armorMatched = filterMatches(armorTargets);
        if (armorMatched.length) {
          var armorText = combineTexts([armor.armorBonus, armor.notes]);
          addEntry({
            id: 'coregear:powerArmor', scope: 'specific', sourceType: 'classGear', sourceBadge: '私人作战装甲',
            ownerId: 'powerArmor', ownerName: asString(armor.name).trim() || '私人作战装甲',
            effectText: fallbackEffect(armorText, armorMatched), targets: armorTargets,
            matchedTargets: armorMatched, matchOrigin: 'manual',
          }, WEIGHTS.classGear);
        }
      }
    }

    var terminal = classGear.terminal;
    if (terminal && typeof terminal === 'object') {
      var terminalOwner = asString(terminal.name).trim() || '个人终端';
      var terminalExplicit = normalizeTargetList(terminal.linkageTargets);
      if (terminalExplicit.length) {
        var terminalMatched = filterMatches(terminalExplicit);
        if (terminalMatched.length) {
          var terminalText = combineTexts([terminal.notes, terminal.summary, terminal.features]);
          addEntry({
            id: 'coregear:terminal', scope: 'specific', sourceType: 'classGear', sourceBadge: '个人终端',
            ownerId: asString(terminal.id) || 'terminal', ownerName: terminalOwner,
            effectText: fallbackEffect(terminalText, terminalMatched), targets: terminalExplicit,
            matchedTargets: terminalMatched, matchOrigin: 'manual',
          }, WEIGHTS.manual);
        }
      } else if (asString(terminal.notes).trim()) {
        var terminalNotes = combineTexts([terminal.notes]);
        var terminalAuto = resolveTargets([], [terminalNotes], terminalOwner);
        if (terminalAuto.matched.length) {
          addEntry({
            id: 'coregear:terminal:notes', scope: 'specific', sourceType: 'classGear', sourceBadge: '个人终端',
            ownerId: asString(terminal.id) || 'terminal', ownerName: terminalOwner,
            effectText: fallbackEffect(terminalNotes, terminalAuto.matched), targets: terminalAuto.targets,
            matchedTargets: terminalAuto.matched, matchOrigin: 'auto',
          }, WEIGHTS.classGear);
        }
      }
      var accessories = Array.isArray(terminal.accessories) ? terminal.accessories : [];
      accessories.forEach(function (accessory, index) {
        if (!accessory || typeof accessory !== 'object' || accessory.equipped === false) return;
        var accessoryId = accessory.id !== null && accessory.id !== undefined && asString(accessory.id).trim()
          ? asString(accessory.id).trim()
          : 'accessory_' + index;
        var accessoryOwner = asString(accessory.name).trim() || terminalOwner;
        var accessoryText = combineTexts([accessory.effect, accessory.description, accessory.notes]);
        var accessoryResolved = resolveTargets(
          accessory.linkageTargets,
          accessoryText ? [accessoryText] : [],
          asString(accessory.name).trim() || terminalOwner
        );
        if (!accessoryResolved.matched.length) return;
        addEntry({
          id: 'coregear:terminal:' + accessoryId, scope: 'specific', sourceType: 'classGear', sourceBadge: '个人终端',
          ownerId: accessoryId, ownerName: accessoryOwner,
          effectText: fallbackEffect(accessoryText, accessoryResolved.matched),
          targets: accessoryResolved.targets, matchedTargets: accessoryResolved.matched,
          matchOrigin: accessoryResolved.explicit ? 'manual' : 'auto',
        }, accessoryResolved.explicit ? WEIGHTS.manual : WEIGHTS.classGear);
      });
    }

    function gearFieldsText(gear) {
      if (Array.isArray(gear.fields)) {
        return gear.fields.map(function (field) {
          if (!field || typeof field !== 'object') return asString(field);
          return [asString(field.key).trim(), asString(field.value).trim()].filter(Boolean).join('：');
        }).filter(Boolean).join('\n');
      }
      return asString(gear.fields).trim();
    }

    function addSimpleCoreGear(gear, id, badge, defaultName, texts) {
      if (!gear || typeof gear !== 'object') return;
      var ownerName = asString(gear.name).trim() || defaultName;
      var effectText = combineTexts(texts);
      var resolved = resolveTargets(gear.linkageTargets, effectText ? [effectText] : [], ownerName);
      if (!resolved.matched.length) return;
      addEntry({
        id: id, scope: 'specific', sourceType: 'classGear', sourceBadge: badge,
        ownerId: id.split(':')[1] || id, ownerName: ownerName,
        effectText: fallbackEffect(effectText, resolved.matched), targets: resolved.targets,
        matchedTargets: resolved.matched, matchOrigin: resolved.explicit ? 'manual' : 'auto',
      }, resolved.explicit ? WEIGHTS.manual : WEIGHTS.classGear);
    }

    var soulVessel = classGear.soulVessel;
    if (soulVessel && typeof soulVessel === 'object') {
      addSimpleCoreGear(soulVessel, 'coregear:soulVessel', '本命秘器', '本命秘器', [
        soulVessel.effect, soulVessel.description, soulVessel.ruleAbility, soulVessel.notes, gearFieldsText(soulVessel),
      ]);
    }
    var spiritCylinder = classGear.spiritCylinder;
    if (spiritCylinder && typeof spiritCylinder === 'object') {
      addSimpleCoreGear(spiritCylinder, 'coregear:spiritCylinder', '聚灵筒', '聚灵筒', [
        spiritCylinder.effect, spiritCylinder.description, spiritCylinder.notes, gearFieldsText(spiritCylinder),
      ]);
    }

    // 3. Backpack items: explicit targets take priority over prose scanning.
    var inventory = c.inventory && typeof c.inventory === 'object' ? c.inventory : {};
    var backpack = Array.isArray(inventory.backpack) ? inventory.backpack : [];
    backpack.forEach(function (item, index) {
      if (!item || typeof item !== 'object') return;
      var itemId = item.id !== null && item.id !== undefined && asString(item.id).trim()
        ? asString(item.id).trim()
        : 'backpack_' + index;
      var itemTexts = [item.effect, item.summary, item.notes, item.description];
      var itemText = combineTexts(itemTexts);
      var itemResolved = resolveTargets(item.linkageTargets, itemText ? [itemText] : [], asString(item.name).trim());
      if (!itemResolved.matched.length) return;
      addEntry({
        id: 'item:' + itemId, scope: 'specific', sourceType: 'item', sourceBadge: '行囊装备',
        ownerId: itemId, ownerName: asString(item.name).trim() || '行囊物品',
        effectText: fallbackEffect(itemText, itemResolved.matched), targets: itemResolved.targets,
        matchedTargets: itemResolved.matched, matchOrigin: itemResolved.explicit ? 'manual' : 'auto',
      }, itemResolved.explicit ? WEIGHTS.manual : WEIGHTS.itemAuto);
    });

    // 4a. Automatically derived class/subclass/role traits.
    flattenAutoFeatures(opts.autoFeatureGroups).forEach(function (item) {
      var feature = item.feature;
      var featureText = combineTexts([feature.effect, feature.description]);
      var resolved = resolveTargets(
        feature.linkageTargets,
        featureText ? [featureText] : [],
        asString(feature.name).trim() || asString(feature.title).trim()
      );
      if (!resolved.matched.length) return;
      var featureId = item.id || ('auto_' + item.index);
      addEntry({
        id: 'trait:' + featureId, scope: 'specific', sourceType: 'trait', sourceBadge: '角色特性',
        ownerId: feature.id !== null && feature.id !== undefined ? asString(feature.id) : '',
        ownerName: asString(feature.name).trim() || asString(feature.title).trim() || item.group || '角色特性',
        effectText: fallbackEffect(featureText, resolved.matched), targets: resolved.targets,
        matchedTargets: resolved.matched, matchOrigin: resolved.explicit ? 'manual' : 'auto',
      }, resolved.explicit ? WEIGHTS.manual : WEIGHTS.trait);
    });

    // 4b. Player-selected traits.
    var customTraits = Array.isArray(c.customTraits) ? c.customTraits : [];
    customTraits.forEach(function (trait, index) {
      if (!trait || typeof trait !== 'object') return;
      var traitId = trait.id !== null && trait.id !== undefined && asString(trait.id).trim()
        ? asString(trait.id).trim()
        : 'custom_' + index;
      var traitText = combineTexts([trait.effect, trait.note]);
      var traitResolved = resolveTargets(
        trait.linkageTargets,
        traitText ? [traitText] : [],
        asString(trait.name).trim()
      );
      if (!traitResolved.matched.length) return;
      addEntry({
        id: 'trait:' + traitId, scope: 'specific', sourceType: 'customTrait', sourceBadge: '自选特性',
        ownerId: traitId, ownerName: asString(trait.name).trim() || '自选特性',
        effectText: fallbackEffect(traitText, traitResolved.matched), targets: traitResolved.targets,
        matchedTargets: traitResolved.matched, matchOrigin: traitResolved.explicit ? 'manual' : 'auto',
      }, traitResolved.explicit ? WEIGHTS.manual : WEIGHTS.customTrait);
    });

    // 5. Other equipped skills (skip the target itself and same-name skills).
    var skills = Array.isArray(c.skills) ? c.skills : [];
    skills.forEach(function (skill, index) {
      if (!skill || typeof skill !== 'object' || skill.equipped === false) return;
      var sameId = skill.id !== null && skill.id !== undefined && target.id !== null && target.id !== undefined
        && asString(skill.id) === asString(target.id);
      var sameName = asString(skill.name).trim() && normalizeCompare(skill.name) === normalizeCompare(target.name);
      if (sameId || sameName) return;
      var skillId = skill.id !== null && skill.id !== undefined && asString(skill.id).trim()
        ? asString(skill.id).trim()
        : 'skill_' + index;
      var skillTexts = [
        getFieldValue(skill, '被动效果'),
        getFieldValue(skill, '效果'),
        getFieldValue(skill, '描述'),
        skill.effect,
        skill.description,
      ];
      var skillText = combineTexts(skillTexts);
      var skillResolved = resolveTargets(
        skill.linkageTargets,
        skillText ? [skillText] : [],
        asString(skill.name).trim()
      );
      if (!skillResolved.matched.length) return;
      addEntry({
        id: 'skill:' + skillId, scope: 'specific', sourceType: 'skill', sourceBadge: '技能联动',
        ownerId: skillId, ownerName: asString(skill.name).trim() || '技能联动',
        effectText: fallbackEffect(skillText, skillResolved.matched), targets: skillResolved.targets,
        matchedTargets: skillResolved.matched, matchOrigin: skillResolved.explicit ? 'manual' : 'auto',
      }, skillResolved.explicit ? WEIGHTS.manual : WEIGHTS.skill);
    });

    records.sort(function (left, right) {
      return right.weight - left.weight || left.order - right.order;
    });
    var result = { specific: [], global: [], grant: [], activeCount: 0, mutedCount: 0 };
    var seenIds = Object.create(null);
    records.forEach(function (record) {
      var entry = record.entry;
      if (seenIds[entry.id]) return;
      seenIds[entry.id] = true;
      entry.muted = mutedSet.has(entry.id);
      if (entry.muted) result.mutedCount += 1;
      else result.activeCount += 1;
      if (entry.scope === 'grant') result.grant.push(entry);
      else if (entry.scope === 'global') result.global.push(entry);
      else result.specific.push(entry);
    });
    return result;
  }

  return {
    splitTargets: splitTargets,
    extractAutoTargets: extractAutoTargets,
    extractHighlightBadges: extractHighlightBadges,
    makeLinkageSummary: makeLinkageSummary,
    matchesTargetSkill: matchesTargetSkill,
    collectSkillLinkages: collectSkillLinkages,
  };
});
