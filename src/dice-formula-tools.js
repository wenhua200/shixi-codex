/* v0.5.0 unified "dice + arithmetic" parser for the card and the Node backend.
 * UMD, zero dependencies: browser gets window.SHIXI_DICE_TOOLS, Node gets module.exports.
 * All dice counts, die sides and modifiers are rounded with Math.floor semantics
 * (negative modifiers keep their sign and truncate toward zero after flooring the magnitude).
 * Commands use the SealDice / QQ dice-bot format: .r <formula>.
 */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module && module.exports) module.exports = api;
  if (root) root.SHIXI_DICE_TOOLS = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULT_NAMES = [
    '力量', '敏捷', '体质', '智力', '气质', '意志', '感知', '意志力',
    '等级', '武者等级', '科技战士等级', '契约人等级', '魔法师等级', '异能者等级', '秘器师等级', '传承人等级', '超级使用者等级',
    '当前生命', '当前生命值', '生命', '生命值', '生命上限', '生命值上限', '生命最大值',
    '当前精神', '当前精神力', '精神', '精神力', '精神上限', '精神力上限', '精神力最大值',
    '当前智力', '智力上限', '当前气', '气', '气上限', '气的上限', '气的最大值', '气最大值',
    '护甲', '护甲值', '抗性', '命中', '命中率', '技能数量',
    '自定义1', '自定义2', '自定义3', '自定义4', '自定义5', '自定义6', '自定义7',
  ];

  var CN_DIGITS = { '零': 0, '一': 1, '二': 2, '两': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  function isSpace(ch) {
    return ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\u3000' || ch === '\u00a0';
  }

  function isDigit(ch) {
    if (!ch) return false;
    return (ch >= '0' && ch <= '9') || (ch >= '\uFF10' && ch <= '\uFF19');
  }

  function digitOf(ch) {
    return ch >= '\uFF10' && ch <= '\uFF19' ? ch.charCodeAt(0) - 0xFF10 : ch.charCodeAt(0) - 48;
  }

  function opOf(ch) {
    if (ch === '+' || ch === '＋') return '+';
    if (ch === '-' || ch === '－' || ch === '−' || ch === '—') return '-';
    if (ch === '*' || ch === '×' || ch === '＊') return '*';
    if (ch === '/' || ch === '÷' || ch === '／' || ch === '∕' || ch === '\\' || ch === '＼') return '/';
    return null;
  }

  function isOpen(ch) { return ch === '(' || ch === '（'; }
  function isClose(ch) { return ch === ')' || ch === '）'; }
  function isD(ch) { return ch === 'd' || ch === 'D'; }

  function numText(n) {
    if (!Number.isFinite(n)) return '0';
    if (Object.is(n, -0)) n = 0;
    return String(Math.round(n * 1e9) / 1e9);
  }

  function escapeError(message, position) {
    return { parse: true, message: message || '算式无法解析', position: position || 0 };
  }

  function cnNumber(raw) {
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

  // ------------------------------------------------------------------------
  // Reference names
  // ------------------------------------------------------------------------
  function addName(list, seen, name, formula) {
    var key = String(name == null ? '' : name);
    var target = String(formula == null ? key : formula);
    if (!key || !target || seen[key]) return;
    seen[key] = true;
    list.push({ name: key, formula: target });
  }

  function buildNames(options) {
    options = options || {};
    var list = [];
    var seen = Object.create(null);
    var catalog = options.catalog || null;
    if (catalog && Array.isArray(catalog.sorted)) {
      catalog.sorted.forEach(function (entry) { if (entry && entry.name) addName(list, seen, entry.name, entry.name); });
    }
    if (Array.isArray(options.extraNames)) {
      options.extraNames.forEach(function (entry) {
        if (typeof entry === 'string') addName(list, seen, entry, entry);
        else if (entry && typeof entry.name === 'string' && entry.name.trim()) addName(list, seen, entry.name.trim(), entry.name.trim());
      });
    }
    if (Array.isArray(options.refTable)) {
      options.refTable.forEach(function (entry) {
        if (!entry) return;
        if (entry.pattern && entry.formulaName) addName(list, seen, entry.pattern, entry.formulaName);
        if (entry.formulaName) addName(list, seen, entry.formulaName, entry.formulaName);
      });
    }
    DEFAULT_NAMES.forEach(function (name) { addName(list, seen, name, name); });
    list.sort(function (a, b) { return b.name.length - a.name.length || a.name.localeCompare(b.name, 'zh-CN'); });
    return list;
  }

  function firstCharsOf(names) {
    var set = Object.create(null);
    names.forEach(function (entry) { if (entry.name) set[entry.name.charAt(0)] = true; });
    '零一二两三四五六七八九十百'.split('').forEach(function (ch) { set[ch] = true; });
    return set;
  }

  // ------------------------------------------------------------------------
  // Small expression parser (numbers, references, + - * / and Chinese phrases)
  // ------------------------------------------------------------------------
  function Parser(text, start, names) {
    this.text = String(text || '');
    this.len = this.text.length;
    this.pos = start || 0;
    this.names = names || [];
    this.usedOperator = false;
    this.usedPhrase = false;
    this.hasParen = false;
    this.hasDice = false;
  }

  Parser.prototype.skip = function () {
    while (this.pos < this.len && isSpace(this.text.charAt(this.pos))) this.pos += 1;
  };

  Parser.prototype.peek = function () { return this.text.charAt(this.pos); };

  Parser.prototype.matchName = function () {
    for (var i = 0; i < this.names.length; i += 1) {
      var entry = this.names[i];
      if (entry.name && this.text.substr(this.pos, entry.name.length) === entry.name) {
        return entry;
      }
    }
    return null;
  };

  Parser.prototype.readArabic = function () {
    var start = this.pos;
    var raw = '';
    while (this.pos < this.len && isDigit(this.text.charAt(this.pos))) {
      raw += String(digitOf(this.text.charAt(this.pos)));
      this.pos += 1;
    }
    if (!raw) return null;
    if (this.text.charAt(this.pos) === '.') {
      this.pos += 1;
      if (!isDigit(this.text.charAt(this.pos))) throw escapeError('小数点后缺少数字', start);
      raw += '.';
      while (this.pos < this.len && isDigit(this.text.charAt(this.pos))) {
        raw += String(digitOf(this.text.charAt(this.pos)));
        this.pos += 1;
      }
    }
    var value = Number(raw);
    if (!Number.isFinite(value)) throw escapeError('数字无效', start);
    return { value: value, raw: raw, start: start, end: this.pos };
  };

  Parser.prototype.readChinese = function () {
    var start = this.pos;
    var raw = '';
    while (this.pos < this.len) {
      var ch = this.text.charAt(this.pos);
      if (Object.prototype.hasOwnProperty.call(CN_DIGITS, ch) || ch === '十' || ch === '百') {
        raw += ch;
        this.pos += 1;
      } else break;
    }
    if (!raw) return null;
    var value = cnNumber(raw);
    if (value === null) throw escapeError('中文数字无效', start);
    return { value: value, raw: raw, start: start, end: this.pos };
  };

  function numNode(value, raw, start, end) {
    return { type: 'num', value: value, raw: raw, start: start, end: end };
  }

  function binary(op, left, right) {
    return { type: 'binary', op: op, left: left, right: right };
  }

  function unary(op, arg) {
    return { type: 'unary', op: op, arg: arg };
  }

  function numValue(n) { return { type: 'num', value: n, raw: String(n) }; }

  Parser.prototype.parsePrimary = function (noDice) {
    this.skip();
    var start = this.pos;
    var ch = this.peek();
    if (!ch) throw escapeError('算式不完整', start);
    if (isOpen(ch)) {
      if (noDice) this.hasParen = true; else this.hasParen = true;
      this.pos += 1;
      var inner = this.parseAdd(true);
      this.skip();
      if (!isClose(this.peek())) throw escapeError('缺少右括号', this.pos);
      this.pos += 1;
      return { type: 'paren', inner: inner, start: start, end: this.pos };
    }
    if (isDigit(ch) || ch === '.') {
      var number = this.readArabic();
      if (!number) throw escapeError('数字无效', start);
      var numberNode = numNode(number.value, number.raw, number.start, number.end);
      this.skip();
      if (this.text.charAt(this.pos) === '倍') {
        this.pos += 1;
        var timesOperand = this.parseUnary(noDice);
        this.usedPhrase = true;
        this.usedOperator = true;
        return binary('*', numberNode, timesOperand);
      }
      if (this.text.substr(this.pos, 2) === '分之') {
        this.pos += 2;
        var denominator = this.readArabic();
        if (!denominator) denominator = this.readChinese();
        if (!denominator) throw escapeError('「分之」后缺少数字', this.pos);
        var fractionOperand = this.parseUnary(noDice);
        this.usedPhrase = true;
        this.usedOperator = true;
        return binary('*', binary('/', numValue(denominator.value), numberNode), fractionOperand);
      }
      return numberNode;
    }
    var cn = this.readChinese();
    if (cn) {
      var cnNode = numNode(cn.value, cn.raw, cn.start, cn.end);
      this.skip();
      if (this.text.charAt(this.pos) === '倍') {
        this.pos += 1;
        var cnTimes = this.parseUnary(noDice);
        this.usedPhrase = true;
        this.usedOperator = true;
        return binary('*', cnNode, cnTimes);
      }
      if (this.text.substr(this.pos, 2) === '分之') {
        this.pos += 2;
        var cnDeno = this.readArabic();
        if (!cnDeno) cnDeno = this.readChinese();
        if (!cnDeno) throw escapeError('「分之」后缺少数字', this.pos);
        var cnFraction = this.parseUnary(noDice);
        this.usedPhrase = true;
        this.usedOperator = true;
        return binary('*', binary('/', numValue(cnDeno.value), cnNode), cnFraction);
      }
      throw escapeError('中文数字只能用于「N倍」或「N分之M」短语', start);
    }
    var entry = this.matchName();
    if (entry) {
      this.pos += entry.name.length;
      var refNode = { type: 'ref', name: entry.formula, start: start, end: this.pos };
      // Postfix phrases: 意志的一半 / 意志的3倍 / 意志的三分之一.
      if (this.text.substr(this.pos, 3) === '的一半') {
        this.pos += 3;
        this.usedPhrase = true;
        this.usedOperator = true;
        return binary('/', refNode, numValue(2));
      }
      if (this.text.substr(this.pos, 3) === '的半数') {
        this.pos += 3;
        this.usedPhrase = true;
        this.usedOperator = true;
        return binary('/', refNode, numValue(2));
      }
      if (this.text.charAt(this.pos) === '的') {
        var save = this.pos;
        this.pos += 1;
        var factor = null;
        try { factor = this.readArabic(); } catch (error) { factor = null; }
        if (!factor) {
          try { factor = this.readChinese(); } catch (error2) { factor = null; }
        }
        if (factor) {
          this.skip();
          if (this.text.charAt(this.pos) === '倍') {
            this.pos += 1;
            this.usedPhrase = true;
            this.usedOperator = true;
            return binary('*', refNode, numValue(factor.value));
          }
          if (this.text.substr(this.pos, 2) === '分之') {
            this.pos += 2;
            var numerator = null;
            try { numerator = this.readArabic(); } catch (error3) { numerator = null; }
            if (!numerator) {
              try { numerator = this.readChinese(); } catch (error4) { numerator = null; }
            }
            if (numerator) {
              this.usedPhrase = true;
              this.usedOperator = true;
              return binary('*', refNode, binary('/', numValue(numerator.value), numValue(factor.value)));
            }
          }
        }
        this.pos = save;
      }
      return refNode;
    }
    throw escapeError('无法识别位置 ' + (this.pos + 1) + ' 的字符', this.pos);
  };

  Parser.prototype.parseUnary = function (noDice) {
    this.skip();
    var ch = this.peek();
    var op = opOf(ch);
    if (op === '+' || op === '-') {
      this.pos += 1;
      this.usedOperator = true;
      return unary(op, this.parseUnary(noDice));
    }
    return this.parsePrimary(noDice);
  };

  Parser.prototype.parseMul = function (noDice) {
    var left = this.parseUnary(noDice);
    while (true) {
      this.skip();
      var op = opOf(this.peek());
      if (op !== '*' && op !== '/') break;
      this.pos += 1;
      this.usedOperator = true;
      var right = this.parseUnary(noDice);
      left = binary(op, left, right);
    }
    return left;
  };

  Parser.prototype.parseSides = function () {
    this.skip();
    return this.parsePrimary(true);
  };

  Parser.prototype.parseTerm = function (noDice) {
    this.skip();
    var start = this.pos;
    var sign = 1;
    while (true) {
      var leading = opOf(this.peek());
      if (leading !== '+' && leading !== '-') break;
      if (leading === '-') sign = -sign;
      this.pos += 1;
      this.usedOperator = true;
      this.skip();
    }
    if (!noDice && isD(this.peek())) {
      this.pos += 1;
      var implicitSides = this.parseSides();
      this.hasDice = true;
      var implicitDice = { type: 'dice', count: null, sides: implicitSides, implicitCount: true, start: start, end: this.pos };
      return sign < 0 ? unary('-', implicitDice) : implicitDice;
    }
    var node = this.parseMul(noDice);
    this.skip();
    if (!noDice && isD(this.peek())) {
      this.pos += 1;
      var sides = this.parseSides();
      this.hasDice = true;
      // The leading sign belongs to the dice term, not to its count expression.
      var dice = { type: 'dice', count: node, sides: sides, implicitCount: false, start: start, end: this.pos };
      node = dice;
    }
    return sign < 0 ? unary('-', node) : node;
  };

  Parser.prototype.parseAdd = function (noDice) {
    var left = this.parseTerm(noDice);
    while (true) {
      this.skip();
      var op = opOf(this.peek());
      if (op !== '+' && op !== '-') break;
      this.pos += 1;
      this.usedOperator = true;
      var right = this.parseTerm(noDice);
      left = binary(op, left, right);
    }
    return left;
  };

  function parseAt(text, start, names) {
    var parser = new Parser(text, start, names);
    parser.skip();
    var actualStart = parser.pos;
    var node;
    try {
      node = parser.parseAdd(false);
      parser.skip();
    } catch (error) {
      if (error && error.parse) return { ok: false, error: error.message, position: error.position };
      return { ok: false, error: '算式无法解析', position: start };
    }
    if (!node) return { ok: false, error: '算式为空' };
    return {
      ok: true, ast: node, start: actualStart, end: parser.pos,
      usedOperator: parser.usedOperator, usedPhrase: parser.usedPhrase, hasParen: parser.hasParen, hasDice: parser.hasDice,
    };
  }

  // ------------------------------------------------------------------------
  // AST rendering and top-level term flattening
  // ------------------------------------------------------------------------
  function precedence(node) {
    if (!node) return 3;
    if (node.type === 'binary') return node.op === '+' || node.op === '-' ? 1 : 2;
    if (node.type === 'unary') return 3;
    return 3;
  }

  function renderAst(node, parentPrec, isRight) {
    if (!node) return '';
    if (node.type === 'num') return numText(node.value);
    if (node.type === 'ref') return node.name;
    if (node.type === 'paren') return '(' + renderAst(node.inner, 0, false) + ')';
    if (node.type === 'unary') {
      var unaryText = node.op + renderAst(node.arg, 3, false);
      return precedence(node) < (parentPrec || 0) ? '(' + unaryText + ')' : unaryText;
    }
    if (node.type === 'binary') {
      var p = precedence(node);
      var left = renderAst(node.left, p, false);
      var right = renderAst(node.right, p, true);
      // Right child of subtraction/division needs parentheses when it binds same-precedence ops.
      if (isRight && node.parentRight && p === (parentPrec || 0)) right = '(' + right + ')';
      var text = left + node.op + right;
      if (p < (parentPrec || 0)) text = '(' + text + ')';
      return text;
    }
    if (node.type === 'dice') {
      return diceTermText(node);
    }
    return '';
  }

  function isAtomicNode(node) {
    return Boolean(node && (node.type === 'num' || node.type === 'ref' || node.type === 'paren' || node.type === 'dice'));
  }

  function countText(node) {
    if (!node) return '';
    var text = renderAst(node, 0, false);
    return isAtomicNode(node) ? text : '(' + text + ')';
  }

  function sidesText(node) {
    if (!node) return '';
    var text = renderAst(node, 0, false);
    return isAtomicNode(node) ? text : '(' + text + ')';
  }

  function diceTermText(node) {
    return (node.count ? countText(node.count) : '') + 'd' + sidesText(node.sides);
  }

  function flattenTerms(node, sign, out) {
    if (!node) return out;
    if (node.type === 'binary' && (node.op === '+' || node.op === '-')) {
      flattenTerms(node.left, sign, out);
      flattenTerms(node.right, node.op === '-' ? -sign : sign, out);
      return out;
    }
    if (node.type === 'unary' && (node.op === '+' || node.op === '-')) {
      flattenTerms(node.arg, node.op === '-' ? -sign : sign, out);
      return out;
    }
    if (node.type === 'dice') {
      out.push({ kind: 'dice', sign: sign, node: node });
      return out;
    }
    out.push({ kind: 'mod', sign: sign, node: node });
    return out;
  }

  function formulaOfTerms(terms) {
    var out = '';
    terms.forEach(function (term, index) {
      var text = term.kind === 'dice' ? diceTermText(term.node) : renderAst(term.node, 0, false);
      if (term.kind === 'mod' && term.node && term.node.type === 'num') text = numText(term.node.value);
      if (index === 0) out += (term.sign < 0 ? '-' : '') + text;
      else out += (term.sign < 0 ? ' - ' : ' + ') + text;
    });
    return out;
  }

  function segmentText(node) {
    return renderAst(node, 0, false);
  }

  function hasRef(node) {
    if (!node) return false;
    if (node.type === 'ref') return true;
    if (node.type === 'paren') return hasRef(node.inner);
    if (node.type === 'unary') return hasRef(node.arg);
    if (node.type === 'binary') return hasRef(node.left) || hasRef(node.right);
    if (node.type === 'dice') return hasRef(node.count) || hasRef(node.sides);
    return false;
  }

  function hasDiceNode(node) {
    if (!node) return false;
    if (node.type === 'dice') return true;
    if (node.type === 'paren') return hasDiceNode(node.inner);
    if (node.type === 'unary') return hasDiceNode(node.arg);
    if (node.type === 'binary') return hasDiceNode(node.left) || hasDiceNode(node.right);
    return false;
  }

  // ------------------------------------------------------------------------
  // Validation against formula-tools (optional for syntax-only scanning)
  // ------------------------------------------------------------------------
  function validateNode(node, catalog, FT, refs) {
    if (!node) return null;
    if (node.type === 'paren') return validateNode(node.inner, catalog, FT, refs);
    if (node.type === 'unary') return validateNode(node.arg, catalog, FT, refs);
    if (node.type === 'binary') {
      var leftError = validateNode(node.left, catalog, FT, refs);
      if (leftError) return leftError;
      return validateNode(node.right, catalog, FT, refs);
    }
    if (node.type === 'dice') {
      var countError = node.count ? validateSegment(segmentText(node.count), catalog, FT, refs) : null;
      if (countError) return countError;
      return validateSegment(segmentText(node.sides), catalog, FT, refs);
    }
    return validateSegment(segmentText(node), catalog, FT, refs);
  }

  function validateSegment(text, catalog, FT, refs) {
    if (!FT || !catalog) return null;
    var parsed = FT.parseExpression(text, catalog);
    if (!parsed.ok) return parsed.error || '算式无法解析';
    for (var i = 0; i < parsed.refs.length; i += 1) {
      var ref = parsed.refs[i];
      var resolved = catalog.resolve(ref.name);
      if (!resolved.ok) return resolved.message || ('找不到引用「' + ref.name + '」');
      if (refs) refs.push(resolved.key);
    }
    return null;
  }

  function validateAst(node, catalog, FT, refs) {
    if (!FT || !catalog) return null;
    // Validate each top-level arithmetic segment as a whole, then its references.
    var seen = [];
    var error = validateNode(node, catalog, FT, seen);
    if (error) return error;
    seen.forEach(function (key) { if (refs && refs.indexOf(key) < 0) refs.push(key); });
    return null;
  }

  // ------------------------------------------------------------------------
  // Evaluation
  // ------------------------------------------------------------------------
  function evaluateNodeLocal(node) {
    if (!node) return 0;
    if (node.type === 'num') return node.value;
    if (node.type === 'paren') return evaluateNodeLocal(node.inner);
    if (node.type === 'unary') return node.op === '-' ? -evaluateNodeLocal(node.arg) : evaluateNodeLocal(node.arg);
    if (node.type === 'binary') {
      var a = evaluateNodeLocal(node.left);
      var b = evaluateNodeLocal(node.right);
      if (node.op === '+') return a + b;
      if (node.op === '-') return a - b;
      if (node.op === '*') return a * b;
      if (b === 0) throw new Error('除数不能为 0');
      return a / b;
    }
    throw new Error('无法计算');
  }

  function evalSegment(node, catalog, FT, values, refKeys) {
    var text = segmentText(node);
    if (FT && catalog) {
      var result = FT.evaluateLiveFormula(text, catalog, values);
      if (!result.ok) throw new Error(result.error || '算式无法计算');
      if (result.refs) {
        result.refs.forEach(function (ref) { if (ref && ref.key && refKeys && refKeys.indexOf(ref.key) < 0) refKeys.push(ref.key); });
      }
      return result.value;
    }
    if (hasRef(node)) throw new Error('缺少引用目录，无法计算：' + text);
    return evaluateNodeLocal(node);
  }

  function roundedNotice(label, raw, value) {
    var rawText = numText(raw);
    var valueText = numText(value);
    if (rawText === valueText) return '';
    return label + ' ' + rawText + ' → ' + valueText;
  }

  function makeResult(parsed, catalog, FT, values) {
    var terms = flattenTerms(parsed.ast, 1, []);
    var refKeys = [];
    var diceTerms = [];
    var diceList = [];
    var rawModifier = 0;
    var hasModifier = false;
    var notes = [];
    terms.forEach(function (term) {
      if (term.kind === 'dice') {
        var rawCount = term.node.count ? evalSegment(term.node.count, catalog, FT, values, refKeys) : 1;
        if (!Number.isFinite(rawCount)) throw new Error('骰数无法计算');
        var rawSides = evalSegment(term.node.sides, catalog, FT, values, refKeys);
        if (!Number.isFinite(rawSides)) throw new Error('骰面无法计算');
        var count = Math.max(0, Math.floor(rawCount));
        var sides = Math.max(1, Math.floor(rawSides));
        var source = diceTermText(term.node);
        var noteCount = roundedNotice('骰数', rawCount, count);
        if (noteCount) notes.push(noteCount);
        var noteSides = roundedNotice('骰面', rawSides, sides);
        if (noteSides) notes.push(noteSides);
        diceTerms.push({ count: count, rawCount: rawCount, sides: sides, rawSides: rawSides, sign: term.sign, source: source });
        diceList.push({ term: term, count: count, rawCount: rawCount, sides: sides, rawSides: rawSides, sign: term.sign, source: source });
      } else {
        var raw = evalSegment(term.node, catalog, FT, values, refKeys);
        if (!Number.isFinite(raw)) throw new Error('修正值无法计算');
        rawModifier += term.sign * raw;
        hasModifier = true;
      }
    });
    var modifier = rawModifier >= 0 ? Math.floor(rawModifier) : -Math.floor(-rawModifier);
    if (Object.is(modifier, -0)) modifier = 0;
    if (hasModifier) {
      var noteModifier = roundedNotice('修正', rawModifier, modifier);
      if (noteModifier) notes.push(noteModifier);
    }
    var hasDice = diceTerms.length > 0;
    var display = '';
    if (!hasDice) display = numText(modifier);
    else {
      diceTerms.forEach(function (term, index) {
        if (index === 0) display += (term.sign < 0 ? '-' : '') + term.count + 'd' + term.sides;
        else display += (term.sign < 0 ? ' - ' : ' + ') + term.count + 'd' + term.sides;
      });
      if (hasModifier && (modifier !== 0 || rawModifier !== 0)) display += (modifier < 0 ? ' - ' : ' + ') + Math.abs(modifier);
      else if (hasModifier && modifier === 0) display += ' + 0';
    }
    var min = modifier;
    var max = modifier;
    var expected = modifier;
    diceTerms.forEach(function (term) {
      if (term.sign >= 0) {
        min += term.count;
        max += term.count * term.sides;
      } else {
        min -= term.count * term.sides;
        max -= term.count;
      }
      expected += term.sign * term.count * (term.sides + 1) / 2;
    });
    var expectedRounded = Math.round(expected * 1e9) / 1e9;
    return {
      ok: true, hasDice: hasDice, diceTerms: diceTerms, modifier: modifier, rawModifier: rawModifier,
      display: display, command: '.r ' + display.replace(/\s+/g, ''),
      min: min, max: max, expected: expectedRounded, refs: refKeys,
      roundedNote: notes, formula: parsed.formula || formulaOfTerms(terms), raw: parsed.raw,
    };
  }

  function parseAndValidate(expr, catalog, FT) {
    var text = String(expr == null ? '' : expr).trim();
    if (!text) return { ok: false, error: '请输入骰式' };
    var names = buildNames({ catalog: catalog || null });
    var parsed = parseAt(text, 0, names);
    if (!parsed.ok) return { ok: false, error: parsed.error || '骰式无法解析' };
    if (parsed.end < text.length) {
      // The parser accepts a valid prefix; for an explicit API input the whole string must be consumed.
      var rest = text.slice(parsed.end).trim();
      if (rest) return { ok: false, error: '算式末尾多出了无法识别的内容：' + rest.slice(0, 20) };
    }
    var refs = [];
    var error = validateAst(parsed.ast, catalog, FT, refs);
    if (error) return { ok: false, error: error };
    var terms = flattenTerms(parsed.ast, 1, []);
    // A top-level dice term must not hide inside multiplication or arithmetic-only wrappers.
    for (var i = 0; i < terms.length; i += 1) {
      if (terms[i].kind === 'mod' && hasDiceNode(terms[i].node)) {
        return { ok: false, error: '骰子只能与加减算式组合' };
      }
    }
    return { ok: true, parsed: parsed, terms: terms, formula: formulaOfTerms(terms), refs: refs };
  }

  function parseDiceExpression(expr, catalog, FT) {
    var result = parseAndValidate(expr, catalog, FT);
    if (!result.ok) return { ok: false, error: result.error };
    var terms = result.terms;
    var diceTerms = [];
    terms.forEach(function (term) {
      if (term.kind === 'dice') {
        var staticCount = term.node.count && !hasRef(term.node.count) ? evaluateNodeLocal(term.node.count) : null;
        var staticSides = !hasRef(term.node.sides) ? evaluateNodeLocal(term.node.sides) : null;
        diceTerms.push({
          count: staticCount === null ? null : Math.max(0, Math.floor(staticCount)),
          rawCount: staticCount,
          sides: staticSides === null ? null : Math.max(1, Math.floor(staticSides)),
          rawSides: staticSides,
          sign: term.sign,
          source: diceTermText(term.node),
          countExpression: term.node.count ? segmentText(term.node.count) : null,
          sidesExpression: segmentText(term.node.sides),
          implicitCount: Boolean(term.node.implicitCount),
        });
      }
    });
    return {
      ok: true, formula: result.formula, normalized: result.formula, raw: String(expr == null ? '' : expr).trim(),
      hasDice: diceTerms.length > 0, diceTerms: diceTerms, terms: terms,
      hasVariable: result.refs.length > 0, refs: result.refs.slice(),
    };
  }

  function evaluateDiceExpression(expr, catalog, FT, values) {
    var result = parseAndValidate(expr, catalog, FT);
    if (!result.ok) return { ok: false, error: result.error };
    try {
      var evaluated = makeResult({
        ast: result.parsed.ast, formula: result.formula, raw: String(expr == null ? '' : expr).trim(),
      }, catalog, FT, values || {});
      // Validation already resolved references; keep the actual evaluated reference keys in order.
      if (result.refs.length) {
        var ordered = [];
        result.refs.forEach(function (key) { if (key && ordered.indexOf(key) < 0) ordered.push(key); });
        evaluated.refs.forEach(function (key) { if (key && ordered.indexOf(key) < 0) ordered.push(key); });
        evaluated.refs = ordered;
      }
      return evaluated;
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : '骰式无法计算' };
    }
  }

  // ------------------------------------------------------------------------
  // Rolling
  // ------------------------------------------------------------------------
  function rollDiceResult(evaluated, rng) {
    var random = typeof rng === 'function' ? rng : Math.random;
    var total = evaluated && Number.isFinite(evaluated.modifier) ? evaluated.modifier : 0;
    var breakdown = [];
    var terms = evaluated && Array.isArray(evaluated.diceTerms) ? evaluated.diceTerms : [];
    terms.forEach(function (term) {
      var count = Math.max(0, Math.floor(term.count || 0));
      var sides = Math.max(1, Math.floor(term.sides || 1));
      var sign = term.sign < 0 ? -1 : 1;
      var rolls = [];
      var sum = 0;
      for (var i = 0; i < count; i += 1) {
        var value = random();
        if (typeof value !== 'number' || !Number.isFinite(value)) value = 0;
        if (value < 0) value = 0;
        if (value >= 1) value = 0.999999999999;
        var roll = Math.floor(value * sides) + 1;
        if (roll < 1) roll = 1;
        if (roll > sides) roll = sides;
        rolls.push(roll);
        sum += roll;
      }
      var sampleRolls = count <= 20 ? rolls.slice() : rolls.slice(0, 8);
      total += sign * sum;
      breakdown.push({
        label: term.source || (count + 'd' + sides), count: count, sides: sides, sign: sign,
        sum: sign * sum, sampleRolls: sampleRolls,
      });
    });
    return {
      total: total,
      command: evaluated && evaluated.command ? evaluated.command : '',
      display: evaluated && evaluated.display ? evaluated.display : String(total),
      breakdown: breakdown,
    };
  }

  // ------------------------------------------------------------------------
  // Text scanning
  // ------------------------------------------------------------------------
  function contextLabelFor(text, start, end) {
    var beforeStart = start;
    while (beforeStart > 0 && !/[。！？!?；;\n]/.test(text.charAt(beforeStart - 1))) beforeStart -= 1;
    var afterEnd = end;
    while (afterEnd < text.length && !/[。！？!?；;\n]/.test(text.charAt(afterEnd))) afterEnd += 1;
    var before = text.slice(beforeStart, start);
    var after = text.slice(end, afterEnd);
    var sentence = before + ' ' + after;
    var prefix = '';
    if (/沿途/.test(before)) prefix = '沿途';
    else if (/引爆/.test(before) || /引爆/.test(after.slice(0, 12))) prefix = '引爆';
    else if (/每回合|每轮/.test(before)) prefix = '每回合';
    else if (/范围内|半径\s*\d|周围/.test(before)) prefix = '范围';
    else if (/命中|击中/.test(before)) prefix = '命中';
    else if (/受到|承受/.test(before)) prefix = '受击';
    else if (/持续/.test(before)) prefix = '持续';
    var noun = '';
    if (/伤害/.test(sentence)) noun = '伤害';
    else if (/治疗|恢复/.test(sentence)) noun = '治疗';
    else if (/护盾|吸收/.test(sentence)) noun = '护盾';
    else if (/召唤/.test(sentence)) noun = '召唤';
    var label = prefix + noun;
    if (!label) label = prefix || noun || '骰式';
    if (label.length > 10) label = label.slice(0, 10);
    return label;
  }

  function scanInternal(text, options) {
    options = options || {};
    var source = String(text == null ? '' : text);
    if (!source) return [];
    var names = buildNames(options);
    var firstChars = firstCharsOf(names);
    var rows = [];
    for (var i = 0; i < source.length; i += 1) {
      var ch = source.charAt(i);
      var could = isD(ch) || isDigit(ch) || isOpen(ch) || opOf(ch) !== null || (ch === '.') ||
        Boolean(firstChars[ch]) || Object.prototype.hasOwnProperty.call(CN_DIGITS, ch) || ch === '十' || ch === '百';
      if (!could) continue;
      var parsed = parseAt(source, i, names);
      if (!parsed || !parsed.ok) continue;
      var terms = flattenTerms(parsed.ast, 1, []);
      if (options.requireDice && !parsed.hasDice) continue;
      if (options.requireDice) {
        if (terms.length === 1 && terms[0].kind === 'dice' && terms[0].node.implicitCount) continue;
      } else if (!parsed.hasDice && !parsed.usedOperator && !parsed.usedPhrase) {
        continue;
      }
      var formula = formulaOfTerms(terms);
      if (!formula) continue;
      var row = {
        start: parsed.start, end: parsed.end,
        snippet: source.slice(parsed.start, parsed.end),
        formula: formula,
        contextLabel: contextLabelFor(source, parsed.start, parsed.end),
        kind: 'dice', priority: -1,
      };
      if (!options.requireDice) {
        var evaluated = evaluateDiceExpression(formula, options.catalog, options.FT, options.values || {});
        if (!evaluated.ok) continue;
        if (!evaluated.hasDice && (!evaluated.refs || !evaluated.refs.length)) continue;
        row = {
          start: parsed.start, end: parsed.end, snippet: row.snippet, formula: formula,
          contextLabel: row.contextLabel, kind: evaluated.hasDice ? 'dice' : 'formula',
          priority: evaluated.hasDice ? -1 : 0,
          hasDice: evaluated.hasDice, isDice: evaluated.hasDice,
          display: evaluated.display, command: evaluated.command, expected: evaluated.expected,
          min: evaluated.min, max: evaluated.max, refs: evaluated.refs.slice(),
          diceTerms: evaluated.diceTerms, roundedNote: evaluated.roundedNote.slice(),
        };
      }
      rows.push(row);
    }
    rows.sort(function (a, b) { return a.start - b.start || b.end - a.end; });
    var kept = [];
    rows.forEach(function (row) {
      for (var k = 0; k < kept.length; k += 1) {
        if (row.start < kept[k].end && row.end > kept[k].start) return;
      }
      kept.push(row);
    });
    return kept.sort(function (a, b) { return a.start - b.start; });
  }

  function scanDiceExpressionsInText(text, refTable) {
    return scanInternal(text, { requireDice: true, refTable: refTable || [] });
  }

  function scanTextExpressions(text, catalog, FT, values, extraNames) {
    var useCatalog = catalog;
    var extras = Array.isArray(extraNames) ? extraNames : [];
    if (useCatalog && typeof useCatalog.withAlias === 'function') {
      extras.forEach(function (entry) {
        if (!entry || typeof entry.name !== 'string' || !entry.name.trim() || !entry.key) return;
        var name = entry.name.trim();
        if (useCatalog.resolve(name).ok) return;
        useCatalog = useCatalog.withAlias(name, entry.key, entry.kind || 'extra', entry.label || name);
      });
    }
    var rows = scanInternal(text, {
      requireDice: false, catalog: useCatalog, FT: FT, values: values || {}, extraNames: extras,
    });
    return rows;
  }

  function hasDiceSyntax(text) {
    var s = String(text == null ? '' : text)
      .replace(/[０-９]/g, function (ch) { return String.fromCharCode(ch.charCodeAt(0) - 0xFF10 + 48); })
      .replace(/[＋]/g, '+').replace(/[－−—]/g, '-').replace(/[×＊]/g, '*').replace(/[÷／∕]/g, '/')
      .replace(/（/g, '(').replace(/）/g, ')');
    return /(?:^|[^A-Za-z0-9_\u4e00-\u9fa5])[dD]\s*[0-9(]/.test(s) ||
      /[0-9)]\s*[dD]\s*[0-9A-Za-z(\u4e00-\u9fa5]/.test(s) ||
      /[\u4e00-\u9fa5]\s*[dD]\s*[0-9(]/.test(s);
  }

  return {
    parseDiceExpression: parseDiceExpression,
    evaluateDiceExpression: evaluateDiceExpression,
    rollDiceResult: rollDiceResult,
    scanDiceExpressionsInText: scanDiceExpressionsInText,
    scanTextExpressions: scanTextExpressions,
    hasDiceSyntax: hasDiceSyntax,
  };
});
