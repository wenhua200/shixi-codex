/* Shared arithmetic engine for attribute sources and one-shot pool adjustments.
 * Pure functions used by both the browser card and the Node backend.
 *
 * This module only evaluates explicitly whitelisted arithmetic and references.
 * It never uses eval/Function, never rolls dice and never rewrites rule outcomes.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.SHIXI_FORMULA = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MAX_TEXT_LENGTH = 500;
  var MAX_DEPTH = 96;

  var ATTR_DEFS = [
    { key: 'strength', label: '力量' },
    { key: 'agility', label: '敏捷' },
    { key: 'constitution', label: '体质' },
    { key: 'intelligence', label: '智力' },
    { key: 'temperament', label: '气质' },
    { key: 'willpower', label: '意志' },
    { key: 'perception', label: '感知' },
  ];
  var DAMAGE_TYPES = [
    { key: 'all', label: '全能' },
    { key: 'physical', label: '物理' },
    { key: 'energy', label: '能量' },
    { key: 'magic', label: '魔法' },
    { key: 'science', label: '科学' },
    { key: 'mental', label: '精神' },
  ];
  var SPECIAL_DEFS = [];
  ['armor', 'resistance', 'hit'].forEach(function (key) {
    SPECIAL_DEFS.push({ key: key, label: { armor: '护甲', resistance: '抗性', hit: '命中' }[key] });
  });
  DAMAGE_TYPES.forEach(function (type) {
    SPECIAL_DEFS.push({ key: 'dr_' + type.key, label: type.label + '减伤' });
    SPECIAL_DEFS.push({ key: 'db_' + type.key, label: type.label + '增伤' });
  });
  var PROFESSION_CLASS = {
    wuzhe: '武者', keji: '科技战士', qiyue: '契约人',
    mofa: '魔法师', yineng: '异能者', miqi: '秘器师',
  };

  function num(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    if (value === null || value === undefined || value === '') return 0;
    var n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function roundNumber(n) {
    var v = num(n);
    var r = Math.round((v + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(r)) return 0;
    return Object.is(r, -0) ? 0 : r;
  }

  function finiteNumber(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return null;
    var r = Math.round((n + Number.EPSILON) * 100) / 100;
    if (!Number.isFinite(r)) return null;
    return Object.is(r, -0) ? 0 : r;
  }

  function parseLevel(value) {
    if (value === null || value === undefined || value === '') return 0;
    var n = Number(value);
    return Number.isFinite(n) ? Math.max(0, n) : 0;
  }

  function resolveVital(raw, max) {
    var ceiling = roundNumber(Math.max(0, num(max)));
    if (raw === null || raw === undefined || raw === '') return ceiling;
    var n = Number(raw);
    if (!Number.isFinite(n)) return ceiling;
    return roundNumber(Math.min(ceiling, Math.max(0, n)));
  }

  function isSpace(ch) {
    return /\s/.test(ch) || ch === '\u3000';
  }

  function isAsciiDigit(ch) {
    return ch >= '0' && ch <= '9';
  }

  function isFullwidthDigit(ch) {
    return ch >= '\uFF10' && ch <= '\uFF19';
  }

  function digitOf(ch) {
    if (isAsciiDigit(ch)) return ch.charCodeAt(0) - 48;
    return ch.charCodeAt(0) - 0xFF10;
  }

  function opChar(ch) {
    if (ch === '+' || ch === '＋') return '+';
    if (ch === '-' || ch === '－' || ch === '−' || ch === '—') return '-';
    if (ch === '*' || ch === '×' || ch === '＊') return '*';
    if (ch === '/' || ch === '÷' || ch === '／' || ch === '\\' || ch === '＼' || ch === '∕') return '/';
    return null;
  }

  function boundaryAt(text, pos) {
    if (pos >= text.length) return true;
    var ch = text[pos];
    if (isSpace(ch) || ch === '(' || ch === ')' || ch === '（' || ch === '）') return true;
    return opChar(ch) !== null;
  }

  function makeCatalog(entries) {
    var list = entries.slice();
    var byName = Object.create(null);
    var sorted = [];
    list.forEach(function (entry) {
      if (!entry || !entry.name) return;
      if (!byName[entry.name]) byName[entry.name] = [];
      if (!byName[entry.name].some(function (e) { return e.key === entry.key; })) byName[entry.name].push(entry);
      if (!sorted.some(function (e) { return e.name === entry.name; })) sorted.push(entry);
    });
    sorted.sort(function (a, b) { return b.name.length - a.name.length || a.name.localeCompare(b.name, 'zh-CN'); });
    var catalog = {
      entries: list,
      byName: byName,
      sorted: sorted,
      resolve: function (name) {
        var hits = byName[name] || [];
        if (!hits.length) return { ok: false, code: 'unknown_reference', message: '找不到引用「' + name + '」' };
        var keys = [];
        hits.forEach(function (entry) { if (keys.indexOf(entry.key) < 0) keys.push(entry.key); });
        if (keys.length > 1) {
          var kinds = [];
          hits.forEach(function (entry) { if (kinds.indexOf(entry.kind) < 0) kinds.push(entry.kind); });
          return {
            ok: false, code: 'ambiguous_reference', keys: keys,
            message: '引用「' + name + '」有歧义：有 ' + keys.length + ' 个同名目标，请先改成不同的名称',
          };
        }
        return { ok: true, key: keys[0], entry: hits[0] };
      },
    };
    catalog.withAlias = function (name, key, kind, label) {
      var next = makeCatalog(list.concat([{ name: name, key: key, kind: kind || 'keyword', label: label || name }]));
      return next;
    };
    return catalog;
  }

  function buildCatalog(character, options) {
    options = options || {};
    var c = character || {};
    var attrs = Array.isArray(options.attributes) ? options.attributes : ATTR_DEFS;
    var specialties = Array.isArray(options.specials) ? options.specials : SPECIAL_DEFS;
    var entries = [];
    function add(name, key, kind, label, detail) {
      var clean = String(name == null ? '' : name).trim();
      if (!clean) return;
      entries.push({ name: clean, key: key, kind: kind, label: label || clean, detail: detail || '' });
    }
    attrs.forEach(function (def) {
      var name = def.label || def.name || def.key;
      if (def.key === 'intelligence') {
        // A mage's intelligence is used as its upper bound; current intelligence is a separate reference.
      } else {
        add(name, 'attr.' + def.key + '.total', 'attribute', name, '最终属性总值（含天赋、增减与技能代偿）');
      }
      add(name + '天赋', 'attr.' + def.key + '.talent', 'talent', name + '天赋', '这一项的天赋合计（不含属性增减）');
    });

    add('当前生命', 'hp.current', 'vital', '当前生命', '生命值当前值');
    add('当前生命值', 'hp.current', 'vital', '当前生命', '生命值当前值');
    add('生命上限', 'hp.max', 'vital', '生命上限', '扣除代价后的最终可用上限');
    add('生命值上限', 'hp.max', 'vital', '生命上限', '扣除代价后的最终可用上限');
    add('当前精神', 'sp.current', 'vital', '当前精神', '精神力当前值');
    add('当前精神力', 'sp.current', 'vital', '当前精神', '精神力当前值');
    add('精神上限', 'sp.max', 'vital', '精神上限', '扣除代价后的最终可用上限');
    add('精神力上限', 'sp.max', 'vital', '精神上限', '扣除代价后的最终可用上限');
    add('当前智力', 'int.current', 'vital', '当前智力', '智力当前可消耗值；非魔法师为智力上限');
    add('智力', 'int.max', 'vital', '智力', '智力上限（魔法师消耗智力不影响它）');
    add('智力上限', 'int.max', 'vital', '智力上限', '智力最终上限');
    add('当前气', 'qi.current', 'vital', '当前气', '气当前可消耗值；仅武者 Lv.3+ 可用');
    add('气上限', 'qi.max', 'vital', '气上限', '气的最终上限');
    add('气', 'qi.max', 'vital', '气', '气的最终上限');

    specialties.forEach(function (def) {
      add(def.label, 'special.' + def.key, 'special', def.label, '该特殊属性的来源合计');
    });
    for (var i = 0; i < 7; i += 1) {
      var custom = Array.isArray(c.customAttrs) && c.customAttrs[i] ? c.customAttrs[i] : null;
      add('自定义' + (i + 1), 'custom.' + i, 'custom', '自定义' + (i + 1),
        custom ? ('当前显示名：' + (custom.name || '自定义属性' + (i + 1))) : '自定义属性的来源合计');
    }
    if (Array.isArray(c.resources)) {
      c.resources.forEach(function (resource) {
        if (!resource || !resource.id) return;
        add(resource.name, 'resource.' + resource.id, 'resource', resource.name, '该资源的账本余额');
      });
    }
    add('技能数量', 'skills.active', 'skills', '技能数量', '当前生效的普通技能与额外法术；未装配、非本职或未装载的不计');
    add('等级', 'level', 'level', '等级', '角色等级；始终按实时处理');
    return makeCatalog(entries);
  }

  function parseError(message, position) {
    return { ok: false, error: message, position: position };
  }

  function matchAliasAt(text, pos, catalog) {
    if (!catalog || !Array.isArray(catalog.sorted)) return null;
    for (var i = 0; i < catalog.sorted.length; i += 1) {
      var alias = catalog.sorted[i];
      if (!alias || !alias.name) continue;
      if (text.substr(pos, alias.name.length) === alias.name && boundaryAt(text, pos + alias.name.length)) return alias;
    }
    return null;
  }

  function scanUnknownName(text, pos) {
    var end = pos;
    while (end < text.length) {
      var ch = text[end];
      if (isSpace(ch) || ch === '(' || ch === ')' || ch === '（' || ch === '）' || opChar(ch) !== null) break;
      end += 1;
    }
    return text.slice(pos, end);
  }

  /**
   * Parse arithmetic into a small AST. `catalog` lets reference names contain spaces
   * or punctuation (resource display names). Unknown names still produce clear errors.
   */
  function parseExpression(text, catalog) {
    var source = String(text == null ? '' : text);
    if (!source.trim()) return parseError('请输入算式或数值', 0);
    if (source.length > MAX_TEXT_LENGTH) return parseError('算式太长（最多 ' + MAX_TEXT_LENGTH + ' 个字符）', 0);
    var tokens = [];
    var refs = [];
    var pos = 0;
    while (pos < source.length) {
      var ch = source[pos];
      if (isSpace(ch)) { pos += 1; continue; }
      var alias = matchAliasAt(source, pos, catalog);
      if (alias) {
        refs.push({ name: alias.name, explicitLive: false, live: false, position: pos });
        tokens.push({ type: 'ref', index: refs.length - 1 });
        pos += alias.name.length;
        continue;
      }
      if (source.slice(pos, pos + 2) === '实时') {
        var prefixPos = pos;
        pos += 2;
        if (pos >= source.length || isSpace(source[pos])) {
          return parseError('“实时”必须紧挨着后面的引用名', prefixPos);
        }
        var liveAlias = matchAliasAt(source, pos, catalog);
        var liveName;
        var liveRefPos = pos;
        if (liveAlias) {
          liveName = liveAlias.name;
          pos += liveAlias.name.length;
        } else {
          liveName = scanUnknownName(source, pos);
          pos += liveName.length;
        }
        if (!liveName) return parseError('“实时”后缺少引用名', prefixPos);
        refs.push({ name: liveName, explicitLive: true, live: true, position: liveRefPos });
        tokens.push({ type: 'ref', index: refs.length - 1 });
        continue;
      }
      if (isAsciiDigit(ch) || isFullwidthDigit(ch) || (ch === '.' && isAsciiDigit(source[pos + 1] || ''))) {
        var start = pos;
        var rawNum = '';
        while (pos < source.length && (isAsciiDigit(source[pos]) || isFullwidthDigit(source[pos]))) {
          rawNum += String(digitOf(source[pos]));
          pos += 1;
        }
        if (source[pos] === '.') {
          rawNum += '.';
          pos += 1;
          if (!isAsciiDigit(source[pos] || '')) return parseError('小数点后缺少数字', start);
          while (pos < source.length && isAsciiDigit(source[pos])) {
            rawNum += source[pos];
            pos += 1;
          }
        }
        var n = Number(rawNum);
        if (!Number.isFinite(n)) return parseError('数字无效', start);
        tokens.push({ type: 'number', value: n });
        continue;
      }
      var op = opChar(ch);
      if (op) { tokens.push({ type: 'op', op: op }); pos += 1; continue; }
      if (ch === '(' || ch === '（') { tokens.push({ type: 'lparen' }); pos += 1; continue; }
      if (ch === ')' || ch === '）') { tokens.push({ type: 'rparen' }); pos += 1; continue; }
      var unknown = scanUnknownName(source, pos);
      if (!unknown) return parseError('无法识别位置 ' + (pos + 1) + ' 的字符', pos);
      pos += unknown.length;
      refs.push({ name: unknown, explicitLive: false, live: unknown === '等级', position: pos - unknown.length });
      tokens.push({ type: 'ref', index: refs.length - 1 });
    }
    if (!tokens.length) return parseError('请输入算式或数值', 0);
    refs.forEach(function (ref) { if (ref.name === '等级') ref.live = true; });

    var at = 0;
    function peek() { return tokens[at] || null; }
    function isOp(token, wanted) { return token && token.type === 'op' && token.op === wanted; }
    function parsePrimary(depth) {
      if (depth > MAX_DEPTH) throw { parse: true, message: '括号或算式嵌套太深', position: 0 };
      var token = peek();
      if (!token) throw { parse: true, message: '算式不完整，末尾还需要一个数或引用', position: source.length };
      if (token.type === 'number') { at += 1; return { type: 'number', value: token.value }; }
      if (token.type === 'ref') {
        at += 1;
        var ref = refs[token.index];
        return { type: 'ref', index: token.index, name: ref.name, explicitLive: ref.explicitLive };
      }
      if (token.type === 'lparen') {
        at += 1;
        var inner = parseAdd(depth + 1);
        var close = peek();
        if (!close || close.type !== 'rparen') throw { parse: true, message: '缺少右括号', position: source.length };
        at += 1;
        return inner;
      }
      if (token.type === 'rparen') throw { parse: true, message: '多余的右括号，或括号内没有内容', position: 0 };
      if (token.type === 'op') throw { parse: true, message: '运算符“' + token.op + '”前面缺少数或引用', position: 0 };
      throw { parse: true, message: '无法解析的算式片段', position: 0 };
    }
    function parseUnary(depth) {
      if (depth > MAX_DEPTH) throw { parse: true, message: '括号或算式嵌套太深', position: 0 };
      var token = peek();
      if (token && token.type === 'op' && (token.op === '+' || token.op === '-')) {
        at += 1;
        var arg = parseUnary(depth + 1);
        return { type: 'unary', op: token.op, arg: arg };
      }
      return parsePrimary(depth);
    }
    function parseMul(depth) {
      var left = parseUnary(depth);
      while (isOp(peek(), '*') || isOp(peek(), '/')) {
        var op = peek().op;
        at += 1;
        var right = parseUnary(depth);
        left = { type: 'binary', op: op, left: left, right: right };
      }
      return left;
    }
    function parseAdd(depth) {
      var left = parseMul(depth);
      while (isOp(peek(), '+') || isOp(peek(), '-')) {
        var op = peek().op;
        at += 1;
        var right = parseMul(depth);
        left = { type: 'binary', op: op, left: left, right: right };
      }
      return left;
    }
    try {
      var ast = parseAdd(0);
      var rest = peek();
      if (rest) {
        if (rest.type === 'rparen') return parseError('多余的右括号', source.length);
        if (rest.type === 'number' || rest.type === 'ref' || rest.type === 'lparen') {
          return parseError('两个数或引用之间缺少运算符', source.length);
        }
        return parseError('算式在末尾多出了运算符或不完整', source.length);
      }
      return { ok: true, ast: ast, refs: refs, source: source };
    } catch (error) {
      if (error && error.parse) return parseError(error.message, error.position || 0);
      return parseError('算式无法解析', 0);
    }
  }

  function formulaError(code, message) {
    return { formulaError: true, code: code, message: message };
  }

  function evaluateAst(ast, resolveRef) {
    if (!ast) throw formulaError('invalid_formula', '算式为空');
    if (ast.type === 'number') return ast.value;
    if (ast.type === 'ref') return resolveRef(ast);
    if (ast.type === 'unary') {
      var inner = evaluateAst(ast.arg, resolveRef);
      return ast.op === '-' ? -inner : inner;
    }
    if (ast.type === 'binary') {
      var a = evaluateAst(ast.left, resolveRef);
      var b = evaluateAst(ast.right, resolveRef);
      var result;
      if (ast.op === '+') result = a + b;
      else if (ast.op === '-') result = a - b;
      else if (ast.op === '*') result = a * b;
      else {
        if (b === 0) throw formulaError('division_by_zero', '除数不能为 0');
        result = a / b;
      }
      if (!Number.isFinite(result)) throw formulaError('non_finite', '计算结果超出可表示范围');
      return result;
    }
    throw formulaError('invalid_formula', '无法识别的算式节点');
  }

  /** Normalize only the stored shape; semantic errors are reported by deriveCharacter. */
  function normalizeFormula(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || typeof raw.text !== 'string') return null;
    var text = raw.text.trim();
    if (!text || text.length > MAX_TEXT_LENGTH) return null;
    if (!Array.isArray(raw.refs)) return null;
    var refs = [];
    for (var i = 0; i < raw.refs.length; i += 1) {
      var src = raw.refs[i];
      if (!src || typeof src !== 'object') return null;
      if (typeof src.name !== 'string' || !src.name.trim() || src.name.length > 160) return null;
      if (typeof src.key !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,119}$/.test(src.key)) return null;
      var live = src.live === true || src.key === 'level';
      if (live) refs.push({ name: src.name, key: src.key, live: true });
      else {
        var captured = Number(src.value);
        if (!Number.isFinite(captured)) return null;
        refs.push({ name: src.name, key: src.key, live: false, value: roundNumber(captured) });
      }
    }
    // allLive marks skill formulas, whose every reference follows the character.
    return raw.allLive === true ? { text: text, refs: refs, allLive: true } : { text: text, refs: refs };
  }

  /**
   * Compile raw input for editing. Frozen references get a snapshot from `values`.
   * The caller should then check the result with deriveCharacter before saving it.
   */
  function prepareFormula(text, catalog, values) {
    var source = String(text == null ? '' : text).trim();
    var parsed = parseExpression(source, catalog);
    if (!parsed.ok) return { ok: false, code: 'invalid_formula', error: parsed.error, position: parsed.position };
    var refs = [];
    for (var i = 0; i < parsed.refs.length; i += 1) {
      var ref = parsed.refs[i];
      var resolved = catalog.resolve(ref.name);
      if (!resolved.ok) return { ok: false, code: resolved.code, error: resolved.message, position: ref.position };
      var live = ref.explicitLive === true || resolved.key === 'level' || resolved.entry.kind === 'level';
      if (live) refs.push({ name: ref.name, key: resolved.key, live: true });
      else {
        var v = values ? values[resolved.key] : undefined;
        if (typeof v !== 'number' || !Number.isFinite(v)) {
          return { ok: false, code: 'unknown_reference', error: '读不到引用「' + ref.name + '」当前的值', position: ref.position };
        }
        refs.push({ name: ref.name, key: resolved.key, live: false, value: roundNumber(v) });
      }
    }
    return { ok: true, formula: { text: source, refs: refs } };
  }

  /**
   * Compile a formula whose every reference stays live (skill formulas and bonuses
   * follow the character instead of freezing a snapshot).
   */
  function prepareLiveFormula(text, catalog) {
    var source = String(text == null ? '' : text).trim();
    var parsed = parseExpression(source, catalog);
    if (!parsed.ok) return { ok: false, code: 'invalid_formula', error: parsed.error, position: parsed.position };
    var refs = [];
    for (var i = 0; i < parsed.refs.length; i += 1) {
      var ref = parsed.refs[i];
      var resolved = catalog.resolve(ref.name);
      if (!resolved.ok) return { ok: false, code: resolved.code, error: resolved.message, position: ref.position };
      refs.push({ name: ref.name, key: resolved.key, live: true });
    }
    return { ok: true, formula: { text: source, refs: refs, allLive: true } };
  }

  /** Evaluate a display-only formula against the current derived values; nothing is stored. */
  function evaluateLiveFormula(text, catalog, values) {
    var source = String(text == null ? '' : text).trim();
    if (!source) return { ok: false, code: 'invalid_formula', error: '请输入算式或数值' };
    if (source.length > MAX_TEXT_LENGTH) return { ok: false, code: 'invalid_formula', error: '算式太长（最多 ' + MAX_TEXT_LENGTH + ' 个字符）' };
    var parsed = parseExpression(source, catalog);
    if (!parsed.ok) return { ok: false, code: 'invalid_formula', error: parsed.error, position: parsed.position };
    var refs = [];
    try {
      var result = evaluateAst(parsed.ast, function (node) {
        var ref = parsed.refs[node.index];
        var resolved = catalog.resolve(ref.name);
        if (!resolved.ok) throw formulaError(resolved.code, resolved.message);
        var value = values ? values[resolved.key] : undefined;
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw formulaError('unknown_reference', '读不到引用「' + ref.name + '」当前的值');
        }
        refs.push({ name: ref.name, key: resolved.key, value: roundNumber(value) });
        return value;
      });
      var rounded = finiteNumber(result);
      if (rounded === null) throw formulaError('non_finite', '计算结果超出可表示范围');
      return { ok: true, value: rounded, refs: refs };
    } catch (error) {
      if (error && error.formulaError) return { ok: false, code: error.code, error: error.message };
      return { ok: false, code: 'invalid_formula', error: '算式无法计算' };
    }
  }

  /**
   * Evaluate a one-shot pool expression. `当前` means the pre-operation displayed value.
   * A leading operator implicitly continues from 当前: -敏捷 = 当前 - 敏捷, *2 = 当前 * 2.
   */
  function evaluateCurrentInput(text, options) {
    options = options || {};
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return { ok: false, code: 'invalid_formula', error: '请输入数值或算式' };
    if (raw.length > MAX_TEXT_LENGTH) return { ok: false, code: 'invalid_formula', error: '算式太长（最多 ' + MAX_TEXT_LENGTH + ' 个字符）' };
    if (/^[+\-−—*\/\\×÷＋－＊／＼]/.test(raw)) raw = '当前' + raw;
    var catalog = options.catalog;
    if (!catalog || typeof catalog.withAlias !== 'function') {
      catalog = makeCatalog([]);
    }
    var withCurrent = catalog.withAlias('当前', '__current', 'keyword', '当前值');
    var parsed = parseExpression(raw, withCurrent);
    if (!parsed.ok) return { ok: false, code: 'invalid_formula', error: parsed.error, position: parsed.position };
    for (var i = 0; i < parsed.refs.length; i += 1) {
      if (parsed.refs[i].explicitLive) {
        return {
          ok: false, code: 'live_not_allowed',
          error: '当前值只在确认输入时结算一次，不支持“实时”。可写“当前”或直接引用属性、资源等数值。',
        };
      }
    }
    var values = options.values || {};
    var current = num(options.current);
    try {
      var result = evaluateAst(parsed.ast, function (node) {
        var ref = parsed.refs[node.index];
        var resolved = withCurrent.resolve(ref.name);
        if (!resolved.ok) throw formulaError(resolved.code, resolved.message);
        if (resolved.key === '__current') return current;
        var value = values[resolved.key];
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          throw formulaError('unknown_reference', '读不到引用「' + ref.name + '」当前的值');
        }
        return value;
      });
      var roundedRaw = finiteNumber(result);
      if (roundedRaw === null) throw formulaError('non_finite', '计算结果超出可表示范围');
      var ceiling = roundNumber(Math.max(0, num(options.max)));
      var clamped = Math.min(ceiling, Math.max(0, roundedRaw));
      return {
        ok: true,
        value: roundNumber(clamped),
        calculated: roundedRaw,
        max: ceiling,
        reachedMax: Math.abs(clamped - ceiling) < 1e-9,
        clampedLow: roundedRaw < 0,
        clampedHigh: roundedRaw > ceiling,
      };
    } catch (error) {
      if (error && error.formulaError) return { ok: false, code: error.code, error: error.message };
      return { ok: false, code: 'invalid_formula', error: '算式无法计算' };
    }
  }

  /**
   * 与 server/src/magic-kit.mjs 的 resolveGrantedOwner 同口径：
   * 根据 skill.grantedBy 与 c.skillSettings 返回 { kind, markerId, name, active } 或 null。
   */
  function grantedSkillOwner(c, skill) {
    var by = skill && typeof skill === 'object' ? skill.grantedBy : null;
    if (!by || typeof by !== 'object' || Array.isArray(by)) return null;
    if (by.kind === 'base') return { kind: 'base', markerId: '', name: '法术基盘底板', active: true };
    var settings = c && c.skillSettings && typeof c.skillSettings === 'object' ? c.skillSettings : {};
    if (by.kind === 'core') {
      var core = settings.magicCore && typeof settings.magicCore === 'object' && !Array.isArray(settings.magicCore) ? settings.magicCore : null;
      if (!core) return null;
      return { kind: 'core', markerId: core.id, name: core.name || '核心标志物', active: true };
    }
    if (by.kind === 'marker') {
      var markerId = typeof by.markerId === 'string' ? by.markerId : '';
      var markers = Array.isArray(settings.magicMarkers) ? settings.magicMarkers : [];
      for (var i = 0; i < markers.length; i += 1) {
        var marker = markers[i];
        if (marker && typeof marker === 'object' && marker.id === markerId) {
          return { kind: 'marker', markerId: marker.id, name: marker.name || '未命名标志物', active: marker.equipped !== false };
        }
      }
    }
    return null;
  }

  function countActiveSkills(c) {
    var character = c || {};
    var count = 0;
    var seen = Object.create(null);
    (Array.isArray(character.skills) ? character.skills : []).forEach(function (skill) {
      if (!skill || typeof skill !== 'object') return;
      if (skill.id) seen[skill.id] = true;
      if (isSkillActive(character, skill)) count += 1;
    });
    // 兼容兜底：仅当调用方传入未迁移的旧对象（旧数组非空）时按 id 去重补计。
    // 已规范化角色的 magicBaseSpells / addedSpells 恒为空，不会重复计算。
    var settings = character.skillSettings && typeof character.skillSettings === 'object' ? character.skillSettings : {};
    function grantActive(grant) { return grant && typeof grant === 'object' && grant.equipped !== false; }
    function addLegacy(grant) {
      if (!grantActive(grant)) return;
      if (grant.id) {
        if (seen[grant.id]) return;
        seen[grant.id] = true;
      }
      count += 1;
    }
    (Array.isArray(settings.magicBaseSpells) ? settings.magicBaseSpells : []).forEach(addLegacy);
    if (settings.magicCore && typeof settings.magicCore === 'object') {
      (Array.isArray(settings.magicCore.addedSpells) ? settings.magicCore.addedSpells : []).forEach(addLegacy);
    }
    (Array.isArray(settings.magicMarkers) ? settings.magicMarkers : []).forEach(function (marker) {
      if (!marker || marker.equipped === false) return;
      (Array.isArray(marker.addedSpells) ? marker.addedSpells : []).forEach(addLegacy);
    });
    return count;
  }

  /**
   * Whether one ordinary skill currently takes effect: own profession, and equipped
   * when the profession has limited slots. Exclusive 灵术, contracts and 魂技 are
   * always in effect for their own profession; skills without a profession code
   * (legacy free-form) stay in effect.
   */
  function isSkillActive(c, skill) {
    if (!skill || typeof skill !== 'object') return false;
    var profileClass = c && c.profile && c.profile.cls ? c.profile.cls : '';
    if (skill.grantedBy) {
      // 绑定到基盘/核心/标志物的法术：要求角色为魔法师（或匹配其职业码对应职业），
      // 生效与否完全由所属标志物是否装载决定；skill.equipped 仅用于列表置顶。
      var boundClass = skill.professionCode ? PROFESSION_CLASS[skill.professionCode] : '';
      if (profileClass !== '魔法师' && (!boundClass || profileClass !== boundClass)) return false;
      var owner = grantedSkillOwner(c, skill);
      return !!(owner && owner.active);
    }
    var code = skill.professionCode;
    if (!code) return true;
    var expectedClass = PROFESSION_CLASS[code];
    if (!expectedClass) return true;
    if (profileClass !== expectedClass) return false;
    if (code === 'yineng' && skill.skillCategory === 'exclusive') return true;
    if (code === 'wuzhe' || code === 'mofa' || code === 'keji' || code === 'yineng') return skill.equipped !== false;
    return true;
  }

  function nodeLabel(key) {
    if (key === 'hp.current') return '当前生命';
    if (key === 'hp.max') return '生命上限';
    if (key === 'sp.current') return '当前精神';
    if (key === 'sp.max') return '精神上限';
    if (key === 'int.current') return '当前智力';
    if (key === 'int.max') return '智力上限';
    if (key === 'qi.current') return '当前气';
    if (key === 'qi.max') return '气上限';
    if (key === 'skills.active') return '技能数量';
    if (key === 'level') return '等级';
    var m = /^attr\.([a-z]+)\.(talent|extra|total)$/.exec(key);
    if (m) {
      var def = ATTR_DEFS.filter(function (d) { return d.key === m[1]; })[0];
      var name = def ? def.label : m[1];
      return name + (m[2] === 'talent' ? '天赋合计' : m[2] === 'extra' ? '属性增减合计' : '总值');
    }
    m = /^special\.(.+)$/.exec(key);
    if (m) {
      var sd = SPECIAL_DEFS.filter(function (d) { return d.key === m[1]; })[0];
      return sd ? sd.label : m[1];
    }
    m = /^custom\.(\d+)$/.exec(key);
    if (m) return '自定义' + (Number(m[1]) + 1);
    m = /^resource\.(.+)$/.exec(key);
    if (m) return '资源 ' + m[1];
    return key;
  }

  /**
   * Compute every card number with live counter dependencies. It reproduces the
   * existing card rules, but numeric source rows may carry `formula`.
   */
  function deriveCharacter(character, options) {
    options = options || {};
    var c = character || {};
    var catalog = buildCatalog(c, options);
    var attrsDefs = Array.isArray(options.attributes) ? options.attributes : ATTR_DEFS;
    var specialties = Array.isArray(options.specials) ? options.specials : SPECIAL_DEFS;
    var reference = options.reference || { classes: [] };
    var classes = Array.isArray(reference.classes) ? reference.classes : [];
    var profile = c.profile && typeof c.profile === 'object' ? c.profile : {};
    var cls = classes.filter(function (item) { return item && item.name === profile.cls; })[0] || null;
    var level = parseLevel(profile.level);
    var transcendentAttr = null;
    if (level >= 5 && c.talentGrowth && typeof c.talentGrowth === 'object') {
      var farewell = c.talentGrowth.farewell;
      var farewellAttr = farewell && typeof farewell === 'object' ? farewell.attr : '';
      if (typeof farewellAttr === 'string' && ATTR_DEFS.some(function (def) { return def.key === farewellAttr; })) {
        transcendentAttr = farewellAttr;
      }
    }
    var skillCosts = options.skillCosts || { hp: 0, sp: 0, attributePenalties: {}, groups: {}, unknown: [] };
    var penalties = skillCosts.attributePenalties || {};
    // Skill bonuses (see skill-tools.collectSkillBonuses) are formula-capable source
    // rows that follow the same dependency graph as the player's own sources.
    var bonus = options.skillBonuses || null;
    function bonusList(kind, key) {
      if (!bonus || !bonus[kind]) return [];
      var list = key === undefined ? bonus[kind] : bonus[kind][key];
      return Array.isArray(list) ? list : [];
    }
    var nodes = Object.create(null);
    var memo = new Map();
    var visiting = new Map();
    var stack = [];
    var entries = [];
    var issues = [];
    var issueSeen = Object.create(null);

    function addIssue(path, code, message, extra) {
      var issue = { path: path, code: code, message: message };
      if (extra) Object.keys(extra).forEach(function (k) { if (extra[k] !== undefined) issue[k] = extra[k]; });
      var signature = path + '|' + code + '|' + message;
      if (issueSeen[signature]) return issueSeen[signature];
      issueSeen[signature] = issue;
      issues.push(issue);
      return issue;
    }
    function setNode(key, compute) { nodes[key] = compute; }
    function get(key) {
      if (memo.has(key)) return memo.get(key);
      if (!nodes[key]) {
        throw formulaError('unknown_reference', '内部引用不存在：' + key);
      }
      if (visiting.has(key)) {
        var start = visiting.get(key);
        var chain = stack.slice(start).concat([key]);
        throw formulaError('cycle', '存在循环引用：' + chain.map(nodeLabel).join(' → '));
      }
      var index = stack.length;
      visiting.set(key, index);
      stack.push(key);
      try {
        var value = nodes[key]();
        memo.set(key, value);
        return value;
      } finally {
        stack.pop();
        visiting.delete(key);
      }
    }

    function evaluateFormulaItem(item, path) {
      var formula = normalizeFormula(item.formula);
      var fallback = num(item.value);
      var entry = {
        path: path, itemId: item.id || '', name: String(item.name == null ? '' : item.name),
        text: item.formula && typeof item.formula.text === 'string' ? item.formula.text : '',
        status: 'invalid', value: fallback, refs: [], issues: [],
      };
      if (!formula) {
        var bad = addIssue(path, 'invalid_formula', '这一行的算式格式无法识别，暂用上次保存的数值');
        entry.issues.push(bad);
        entries.push(entry);
        return fallback;
      }
      entry.text = formula.text;
      var parsed = parseExpression(formula.text, catalog);
      if (!parsed.ok) {
        var syntaxIssue = addIssue(path, 'invalid_formula', '算式有误：' + parsed.error + '，本行暂用上次有效值', { position: parsed.position });
        entry.issues.push(syntaxIssue);
        entries.push(entry);
        return fallback;
      }
      if (parsed.refs.length !== formula.refs.length) {
        var mismatch = addIssue(path, 'invalid_formula', '算式里的引用记录与保存的引用不一致，请重新输入这一行算式；本行暂用上次有效值');
        entry.issues.push(mismatch);
        entries.push(entry);
        return fallback;
      }
      var mismatchDetail = null;
      for (var r = 0; r < parsed.refs.length; r += 1) {
        var pr = parsed.refs[r];
        var sr = formula.refs[r];
        var expectedLive = pr.explicitLive === true || pr.name === '等级' || formula.allLive === true;
        if (sr.name !== pr.name || sr.live !== expectedLive) { mismatchDetail = '第 ' + (r + 1) + ' 个引用“' + pr.name + '”的记录与算式不一致'; break; }
      }
      if (mismatchDetail) {
        var mismatchIssue = addIssue(path, 'invalid_formula', mismatchDetail + '，请重新输入这一行算式；本行暂用上次有效值');
        entry.issues.push(mismatchIssue);
        entries.push(entry);
        return fallback;
      }
      var resolvedRefs = [];
      var failedIssue = null;
      try {
        if (!item.formula || typeof item.formula.text !== 'string') throw formulaError('invalid_formula', '缺少算式原文');
        var result = evaluateAst(parsed.ast, function (node) {
          var ref = parsed.refs[node.index];
          var stored = formula.refs[node.index];
          if (stored.live) {
            var resolved = catalog.resolve(stored.name);
            if (!resolved.ok) {
              throw formulaError('stale_reference', '引用「' + stored.name + '」已失效：' + resolved.message.replace(/^找不到引用「[^」]+」/, '找不到同名属性、资源或数值').replace('有歧义：', '现在有歧义：'));
            }
            if (resolved.key !== stored.key || (resolved.entry && resolved.entry.kind === 'level') !== (stored.key === 'level')) {
              throw formulaError('stale_reference', '引用「' + stored.name + '」已失效：这个名称现在指向其他数值');
            }
            var value = get(resolved.key);
            resolvedRefs[node.index] = { name: stored.name, key: stored.key, live: true, value: value };
            return value;
          }
          if (typeof stored.value !== 'number' || !Number.isFinite(stored.value)) {
            throw formulaError('invalid_formula', '引用「' + stored.name + '」没有可用的冻结值');
          }
          resolvedRefs[node.index] = { name: stored.name, key: stored.key, live: false, value: stored.value };
          return stored.value;
        });
        var rounded = finiteNumber(result);
        if (rounded === null) throw formulaError('non_finite', '计算结果超出可表示范围');
        entry.value = rounded;
        entry.status = formula.refs.some(function (ref) { return ref.live; }) ? 'live' : 'fixed';
      } catch (error) {
        var info = error && error.formulaError ? error : { code: 'invalid_formula', message: '算式无法计算' };
        var code = info.code === 'cycle' ? 'cycle' : info.code;
        var msg = info.message;
        if (code === 'stale_reference') msg += '；本行暂用上次有效值';
        else if (code === 'division_by_zero' || code === 'non_finite') msg += '；本行暂用上次有效值';
        failedIssue = addIssue(path, code, msg, info.code === 'cycle' ? { cycle: true } : undefined);
        entry.issues.push(failedIssue);
        entry.status = code === 'stale_reference' ? 'stale' : 'invalid';
        entry.value = fallback;
      }
      entry.refs = resolvedRefs.filter(function (ref) { return !!ref; });
      entries.push(entry);
      return entry.value;
    }

    function sumValues(list, basePath, label) {
      var total = 0;
      (Array.isArray(list) ? list : []).forEach(function (item, index) {
        if (!item || typeof item !== 'object') return;
        if (item.formula) total += evaluateFormulaItem(item, basePath + '.' + index);
        else total += num(item.value);
      });
      return roundNumber(total);
    }

    // Attribute totals.
    attrsDefs.forEach(function (def) {
      var src = c.attributes && c.attributes[def.key] && typeof c.attributes[def.key] === 'object'
        ? c.attributes[def.key] : { talentItems: [], extraItems: [] };
      setNode('attr.' + def.key + '.talent', function () {
        return sumValues(src.talentItems, 'attributes.' + def.key + '.talentItems', def.label + '天赋');
      });
      setNode('attr.' + def.key + '.extra', function () {
        return sumValues(src.extraItems, 'attributes.' + def.key + '.extraItems', def.label + '增减');
      });
      setNode('attr.' + def.key + '.skillBonus', function () {
        return sumValues(bonusList('attributes', def.key), 'skillBonuses.attr.' + def.key, def.label + '技能加成');
      });
      setNode('attr.' + def.key + '.total', function () {
        var talent = get('attr.' + def.key + '.talent');
        var extra = get('attr.' + def.key + '.extra');
        return roundNumber(talent + extra - roundNumber(num(penalties[def.key])) + get('attr.' + def.key + '.skillBonus'));
      });
    });

    setNode('extraHp.sum', function () { return sumValues(c.extraHp, 'extraHp', '生命值上限额外来源'); });
    setNode('extraSp.sum', function () { return sumValues(c.extraSp, 'extraSp', '精神力上限额外来源'); });
    setNode('extraQi.sum', function () { return sumValues(c.extraQi, 'extraQi', '气额外来源'); });

    var intelligenceEnabled = Boolean(cls && cls.name === '魔法师' && level >= 2);
    setNode('int.max', function () {
      return roundNumber(Math.max(0, get('attr.intelligence.total')));
    });
    setNode('int.current', function () {
      var max = get('int.max');
      if (!intelligenceEnabled) return max;
      return resolveVital(c.currentIntelligence, max);
    });
    var qiEnabled = Boolean(cls && cls.name === '武者' && level >= 3);
    setNode('qi.skillBonus', function () { return sumValues(bonusList('qi'), 'skillBonuses.qi', '气上限技能加成'); });
    setNode('qi.base', function () {
      return qiEnabled ? level : 0;
    });
    setNode('qi.max', function () {
      return qiEnabled ? roundNumber(Math.max(0, get('qi.base') + get('extraQi.sum') + get('qi.skillBonus'))) : 0;
    });
    setNode('qi.current', function () {
      return qiEnabled ? resolveVital(c.currentQi, get('qi.max')) : 0;
    });

    function setVitalNodes(kind, upper, listKey, currentKey, extraNode) {
      var talentKeys = cls && Array.isArray(cls[kind + 'Talent']) ? cls[kind + 'Talent'] : [];
      var extraAttr = cls ? (cls[kind + 'ExtraAttr'] || null) : null;
      setNode(kind + '.base', function () {
        return cls ? roundNumber(get('attr.' + upper + '.total') * 5) : 0;
      });
      setNode(kind + '.talentPer', function () {
        if (!cls) return 0;
        return roundNumber(talentKeys.reduce(function (total, key) { return total + get('attr.' + key + '.talent'); }, 0));
      });
      setNode(kind + '.talentContribution', function () {
        return cls ? roundNumber(get(kind + '.talentPer') * level) : 0;
      });
      setNode(kind + '.extra', function () {
        return cls ? get(extraNode) : 0;
      });
      setNode(kind + '.attrBonus', function () {
        return cls && extraAttr ? get('attr.' + extraAttr + '.total') : 0;
      });
      setNode(kind + '.skillBonus', function () {
        return sumValues(bonusList(kind), 'skillBonuses.' + kind, (kind === 'hp' ? '生命' : '精神') + '上限技能加成');
      });
      setNode(kind + '.gross', function () {
        if (!cls) return 0;
        return roundNumber(get(kind + '.base') + get(kind + '.talentContribution') + get(kind + '.extra') + get(kind + '.attrBonus') + get(kind + '.skillBonus'));
      });
      setNode(kind + '.beforeCost', function () { return roundNumber(get(kind + '.gross')); });
      setNode(kind + '.cost', function () { return roundNumber(num(skillCosts[kind])); });
      setNode(kind + '.max', function () {
        return roundNumber(Math.max(0, get(kind + '.beforeCost') - get(kind + '.cost')));
      });
      setNode(kind + '.current', function () {
        return resolveVital(c[currentKey], get(kind + '.max'));
      });
    }
    setVitalNodes('hp', 'constitution', 'extraHp', 'currentHp', 'extraHp.sum');
    setVitalNodes('sp', 'willpower', 'extraSp', 'currentSp', 'extraSp.sum');

    specialties.forEach(function (def) {
      setNode('special.' + def.key + '.skillBonus', function () {
        return sumValues(bonusList('specials', def.key), 'skillBonuses.special.' + def.key, def.label + '技能加成');
      });
      setNode('special.' + def.key, function () {
        return roundNumber(sumValues(c.special && c.special[def.key], 'special.' + def.key, def.label) + get('special.' + def.key + '.skillBonus'));
      });
    });
    for (var ci = 0; ci < 7; ci += 1) {
      (function (index) {
        var custom = Array.isArray(c.customAttrs) ? c.customAttrs[index] : null;
        setNode('custom.' + index + '.skillBonus', function () {
          return sumValues(bonusList('customs', String(index)), 'skillBonuses.custom.' + index, '自定义技能加成');
        });
        setNode('custom.' + index, function () {
          return roundNumber(sumValues(custom && custom.items, 'customAttrs.' + index + '.items', (custom && custom.name) || ('自定义属性' + (index + 1))) + get('custom.' + index + '.skillBonus'));
        });
      })(ci);
    }
    (Array.isArray(c.resources) ? c.resources : []).forEach(function (resource) {
      if (!resource || typeof resource.id !== 'string') return;
      setNode('resource.' + resource.id, function () {
        var total = 0;
        (Array.isArray(resource.entries) ? resource.entries : []).forEach(function (entry) { total += num(entry && entry.amount); });
        return roundNumber(total);
      });
    });
    setNode('skills.active', function () { return countActiveSkills(c); });
    setNode('level', function () { return level; });

    // Force evaluation in a stable order so every formula (even on an unused source) is checked.
    attrsDefs.forEach(function (def) {
      get('attr.' + def.key + '.talent');
      get('attr.' + def.key + '.extra');
      get('attr.' + def.key + '.skillBonus');
      get('attr.' + def.key + '.total');
    });
    get('extraHp.sum');
    get('extraSp.sum');
    get('extraQi.sum');
    get('int.max');
    get('int.current');
    get('qi.base');
    get('qi.skillBonus');
    get('qi.max');
    get('qi.current');
    get('hp.current');
    get('sp.current');
    get('hp.skillBonus');
    get('sp.skillBonus');
    specialties.forEach(function (def) { get('special.' + def.key); });
    specialties.forEach(function (def) { get('special.' + def.key + '.skillBonus'); });
    for (var cj = 0; cj < 7; cj += 1) get('custom.' + cj);
    for (var ck2 = 0; ck2 < 7; ck2 += 1) get('custom.' + ck2 + '.skillBonus');
    (Array.isArray(c.resources) ? c.resources : []).forEach(function (resource) {
      if (resource && typeof resource.id === 'string') get('resource.' + resource.id);
    });
    get('skills.active');
    get('level');

    var attrs = {};
    attrsDefs.forEach(function (def) {
      var penalty = roundNumber(num(penalties[def.key]));
      var attr = {
        label: def.label, talent: get('attr.' + def.key + '.talent'),
        extra: get('attr.' + def.key + '.extra'), total: get('attr.' + def.key + '.total'),
        skillBonus: get('attr.' + def.key + '.skillBonus'),
        transcendent: def.key === transcendentAttr,
        dice: def.key === transcendentAttr ? 'D100' : 'D20',
      };
      if (penalty) attr.penalty = penalty;
      attrs[def.key] = attr;
    });
    var intMax = get('int.max');
    var intCurrent = get('int.current');
    var intelligence = {
      enabled: intelligenceEnabled, max: intMax, current: intCurrent,
      spent: roundNumber(Math.max(0, intMax - intCurrent)),
    };
    var qi = {
      enabled: qiEnabled, base: get('qi.base'),
      extra: qiEnabled ? get('extraQi.sum') : 0,
      skillBonus: qiEnabled ? get('qi.skillBonus') : 0,
      max: get('qi.max'), total: get('qi.max'),
      current: get('qi.current'),
      spent: roundNumber(Math.max(0, get('qi.max') - get('qi.current'))),
    };
    if (attrs.intelligence) {
      attrs.intelligence.consumable = intelligenceEnabled;
      attrs.intelligence.max = intMax;
      attrs.intelligence.current = intCurrent;
    }

    var hp = {
      base: get('hp.base'), talentPer: get('hp.talentPer'), talentContribution: get('hp.talentContribution'),
      extra: get('hp.extra'), attrBonus: get('hp.attrBonus'),
      skillBonus: get('hp.skillBonus'),
      beforeCost: get('hp.beforeCost'), cost: get('hp.cost'), max: get('hp.max'), current: get('hp.current'),
      attrKey: cls ? (cls.hpExtraAttr || null) : null,
    };
    hp.total = hp.max;
    hp.costExceeded = hp.cost > hp.beforeCost + 0.0001;
    var sp = {
      base: get('sp.base'), talentPer: get('sp.talentPer'), talentContribution: get('sp.talentContribution'),
      extra: get('sp.extra'), attrBonus: get('sp.attrBonus'),
      skillBonus: get('sp.skillBonus'),
      beforeCost: get('sp.beforeCost'), cost: get('sp.cost'), max: get('sp.max'), current: get('sp.current'),
      attrKey: cls ? (cls.spExtraAttr || null) : null,
    };
    sp.total = sp.max;
    sp.costExceeded = sp.cost > sp.beforeCost + 0.0001;

    var specials = {};
    specialties.forEach(function (def) { specials[def.key] = get('special.' + def.key); });
    var customTotals = [];
    for (var ck = 0; ck < 7; ck += 1) customTotals.push(get('custom.' + ck));
    var resources = {};
    (Array.isArray(c.resources) ? c.resources : []).forEach(function (resource) {
      if (!resource || !resource.id) return;
      resources[resource.id] = { balance: get('resource.' + resource.id), count: Array.isArray(resource.entries) ? resource.entries.length : 0 };
    });
    var skillsList = Array.isArray(c.skills) ? c.skills : [];
    var knowledgeList = Array.isArray(c.knowledge) ? c.knowledge : [];
    var inventory = c.inventory && typeof c.inventory === 'object' ? c.inventory : {};
    var relations = c.relations && typeof c.relations === 'object' ? c.relations : {};
    function itemHasContent(i) {
      if (!i || typeof i !== 'object') return false;
      if (String(i.name || '').trim() || String(i.description || '').trim() || String(i.summary || '').trim() || String(i.effect || '').trim() || String(i.notes || '').trim() || String(i.quality || '').trim() || String(i.type || '').trim() || String(i.price || '').trim()) return true;
      return Array.isArray(i.fields) && i.fields.some(function (f) { return f && (String(f.key || '').trim() || String(f.value || '').trim()); });
    }
    var counts = {
      skills: skillsList.length,
      activeSkills: get('skills.active'),
      knowledge: knowledgeList.filter(function (k) { return k && (String(k.name || '').trim() || String(k.level || '').trim() || Number(k.proficiency)); }).length,
      backpack: (Array.isArray(inventory.backpack) ? inventory.backpack : []).filter(itemHasContent).length,
      warehouse: (Array.isArray(inventory.warehouse) ? inventory.warehouse : []).filter(itemHasContent).length,
      allies: (Array.isArray(relations.allies) ? relations.allies : []).filter(function (r) { return r && (String(r.name || '').trim() || String(r.relation || '').trim() || String(r.summary || '').trim()); }).length,
      grudges: (Array.isArray(relations.grudges) ? relations.grudges : []).filter(function (r) { return r && (String(r.name || '').trim() || String(r.relation || '').trim() || String(r.summary || '').trim()); }).length,
      customTraits: (Array.isArray(c.customTraits) ? c.customTraits : []).filter(function (t) { return t && (String(t.name || '').trim() || String(t.effect || '').trim() || String(t.note || '').trim()); }).length,
    };
    var referenceValues = { level: level, 'skills.active': get('skills.active') };
    attrsDefs.forEach(function (def) {
      referenceValues['attr.' + def.key + '.talent'] = get('attr.' + def.key + '.talent');
      referenceValues['attr.' + def.key + '.total'] = get('attr.' + def.key + '.total');
    });
    referenceValues['int.max'] = intMax;
    referenceValues['int.current'] = intCurrent;
    referenceValues['qi.max'] = get('qi.max');
    referenceValues['qi.current'] = get('qi.current');
    ['hp', 'sp'].forEach(function (kind) {
      referenceValues[kind + '.current'] = get(kind + '.current');
      referenceValues[kind + '.max'] = get(kind + '.max');
    });
    specialties.forEach(function (def) { referenceValues['special.' + def.key] = specials[def.key]; });
    customTotals.forEach(function (value, index) { referenceValues['custom.' + index] = value; });
    Object.keys(resources).forEach(function (id) { referenceValues['resource.' + id] = resources[id].balance; });

    var skillBonusTotals = { attributes: {}, specials: {}, customs: {}, hp: get('hp.skillBonus'), sp: get('sp.skillBonus'), qi: get('qi.skillBonus') };
    attrsDefs.forEach(function (def) { skillBonusTotals.attributes[def.key] = get('attr.' + def.key + '.skillBonus'); });
    specialties.forEach(function (def) { skillBonusTotals.specials[def.key] = get('special.' + def.key + '.skillBonus'); });
    for (var cb = 0; cb < 7; cb += 1) skillBonusTotals.customs[cb] = get('custom.' + cb + '.skillBonus');

    return {
      attrs: attrs, hp: hp, sp: sp, intelligence: intelligence, qi: qi,
      transcendentAttr: transcendentAttr,
      specials: specials, customTotals: customTotals, resources: resources, counts: counts,
      cls: cls, class: cls ? cls.name : null, subclass: profile.subclass || '', origin: profile.origin || '', level: level,
      skillCosts: skillCosts, activeSkills: get('skills.active'), referenceValues: referenceValues,
      skillBonuses: skillBonusTotals,
      formulas: { entries: entries, issues: issues },
    };
  }

  /** Keep cached `value` on source items current after a derivation (the source text stays intact). */
  function syncFormulaValues(character, derived) {
    var entries = derived && derived.formulas && Array.isArray(derived.formulas.entries) ? derived.formulas.entries : [];
    entries.forEach(function (entry) {
      var keys = String(entry.path || '').split('.');
      var holder = character;
      for (var i = 0; i < keys.length; i += 1) {
        if (holder === null || holder === undefined || typeof holder !== 'object') { holder = null; break; }
        holder = holder[keys[i]];
      }
      if (holder && typeof holder === 'object' && Object.prototype.hasOwnProperty.call(holder, 'formula')) {
        holder.value = entry.value;
      }
    });
    return derived;
  }

  function formulaErrorText(error) {
    if (!error) return '';
    return error.error || error.message || '算式有误';
  }

  return {
    ATTR_DEFS: ATTR_DEFS,
    SPECIAL_DEFS: SPECIAL_DEFS,
    roundNumber: roundNumber,
    buildCatalog: buildCatalog,
    parseExpression: parseExpression,
    prepareFormula: prepareFormula,
    prepareLiveFormula: prepareLiveFormula,
    evaluateLiveFormula: evaluateLiveFormula,
    normalizeFormula: normalizeFormula,
    evaluateCurrentInput: evaluateCurrentInput,
    isSkillActive: isSkillActive,
    countActiveSkills: countActiveSkills,
    grantedSkillOwner: grantedSkillOwner,
    deriveCharacter: deriveCharacter,
    syncFormulaValues: syncFormulaValues,
    formulaErrorText: formulaErrorText,
  };
});
