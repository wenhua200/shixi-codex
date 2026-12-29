/* Legacy 《全时空领域》 1.3.0 standard character card (.xlsx) importer.
 * Pure, zero-dependency browser/Node helper: tiny ZIP reader, raw DEFLATE
 * inflater, XML workbook reader and character conversion. Non-standard content
 * is discarded and reported in `warnings` instead of being silently altered.
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
    module.exports.parseXlsxCharacter = api.parseXlsxCharacter;
    module.exports.unzip = api.unzip;
    module.exports.decodeUtf8 = api.decodeUtf8;
  }
  if (root) root.SHIXI_XLSX_IMPORT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  var ERROR_PREFIX = '不是有效的《全时空领域》1.3.0 标准角色卡 (.xlsx) 文件：';
  var ALL_SHEETS = ['基础', '主要数据', '属性详细', '技能与职业核心', '故乡与职业特性', '背包和仓库', '账单', '人际关系', '职业特性', '故乡特性', '自动技能', '编号'];
  var CORE_SHEETS = ['基础', '主要数据', '属性详细'];
  var READONLY_SHEETS = { '职业特性': true, '故乡特性': true, '自动技能': true, '编号': true };

  var ATTR_DEFS = [
    { key: 'strength', label: '力量', odd: 7 },
    { key: 'agility', label: '敏捷', odd: 11 },
    { key: 'constitution', label: '体质', odd: 15 },
    { key: 'intelligence', label: '智力', odd: 19 },
    { key: 'temperament', label: '气质', odd: 23 },
    { key: 'willpower', label: '意志', odd: 27 },
    { key: 'perception', label: '感知', odd: 31 },
  ];

  // The live character model uses `resistance` for 抗性 (not `resist`).
  var SPECIAL_DEFS = [
    { key: 'armor', label: '护甲', odd: 43 },
    { key: 'resistance', label: '抗性', odd: 45 },
    { key: 'hit', label: '命中', odd: 47 },
    { key: 'dr_all', label: '全能减伤', odd: 49 },
    { key: 'dr_phys', label: '物理减伤', odd: 51 },
    { key: 'dr_energy', label: '能量减伤', odd: 53 },
    { key: 'dr_magic', label: '魔法减伤', odd: 55 },
    { key: 'dr_sci', label: '科学减伤', odd: 57 },
    { key: 'dr_mental', label: '精神减伤', odd: 59 },
    { key: 'db_all', label: '全能增伤', odd: 61 },
    { key: 'db_phys', label: '物理增伤', odd: 63 },
    { key: 'db_energy', label: '能量增伤', odd: 65 },
    { key: 'db_magic', label: '魔法增伤', odd: 67 },
    { key: 'db_sci', label: '科学增伤', odd: 69 },
    { key: 'db_mental', label: '精神增伤', odd: 71 },
  ];
  var SPECIAL_KEYS = SPECIAL_DEFS.map(function (def) { return def.key; });

  var RESOURCE_PAIRS = [
    { id: 'coin', name: '时空币', nameCol: 2, amountCol: 3, exactHeader: '时空币账单' },
    { id: 'inspiration', name: '灵感', nameCol: 4, amountCol: 5, keyword: '灵感' },
    { id: 'contacts', name: '人脉', nameCol: 6, amountCol: 7, keyword: '人脉' },
    { id: 'grudge', name: '怨缠', nameCol: 8, amountCol: 9, keyword: '怨缠' },
    { id: 'wonder', name: '奇遇', nameCol: 10, amountCol: 11, keyword: '奇遇' },
    { id: 'clue', name: '线索', nameCol: 12, amountCol: 13, keyword: '线索' },
    { id: 'renown', name: '声望', nameCol: 14, amountCol: 15, keyword: '声望' },
    { id: 'custom1', name: '自定义资源1', nameCol: 16, amountCol: 17, custom: true },
    { id: 'custom2', name: '自定义资源2', nameCol: 18, amountCol: 19, custom: true },
    { id: 'custom3', name: '自定义资源3', nameCol: 20, amountCol: 21, custom: true },
  ];

  var SKILL_CODES = ['wuzhe', 'keji', 'qiyue', 'mofa', 'yineng', 'miqi'];
  var CLASS_CODE_BY_NAME = {
    '武者': 'wuzhe', '科技战士': 'keji', '契约人': 'qiyue',
    '魔法师': 'mofa', '异能者': 'yineng', '秘器师': 'miqi',
  };

  var LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  var LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  var DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  var DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  var CODE_LENGTH_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  function trim(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function previewText(value) {
    var text = String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
    return text.length > 120 ? text.slice(0, 117) + '...' : text;
  }

  function createWarnings() {
    var list = [];
    return {
      list: list,
      add: function (sheet, cell, reason, preview) {
        list.push({
          sheet: String(sheet || ''),
          cell: String(cell || ''),
          reason: String(reason || ''),
          preview: previewText(preview),
        });
      },
    };
  }

  function addAggregatedWarning(warnings, sheet, items, reason) {
    if (!items || !items.length) return;
    var labels = [];
    var previews = [];
    var limit = Math.min(items.length, 12);
    for (var i = 0; i < limit; i += 1) {
      labels.push(items[i].cell);
      if (previews.length < 3 && items[i].preview) previews.push(items[i].preview);
    }
    var cellText = labels.join('、') + (items.length > limit ? ' 等 ' + items.length + ' 格' : '');
    warnings.add(sheet, cellText, reason + '（共 ' + items.length + ' 格）', previews.join(' / '));
  }

  // ------------------------------------------------------------------------
  // ZIP reader + RFC-1951 raw DEFLATE inflater
  // ------------------------------------------------------------------------

  function decodeUtf8(bytes) {
    if (!bytes) return '';
    if (typeof TextDecoder !== 'undefined') {
      try { return new TextDecoder('utf-8').decode(bytes); } catch (error) { /* manual fallback below */ }
    }
    var out = '';
    var i = 0;
    while (i < bytes.length) {
      var b = bytes[i++];
      var code;
      if (b < 0x80) code = b;
      else if (b >= 0xC0 && b < 0xE0 && i < bytes.length) code = ((b & 0x1F) << 6) | (bytes[i++] & 0x3F);
      else if (b >= 0xE0 && b < 0xF0 && i + 1 < bytes.length) {
        code = ((b & 0x0F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
      } else if (b >= 0xF0 && b < 0xF8 && i + 2 < bytes.length) {
        code = ((b & 0x07) << 18) | ((bytes[i++] & 0x3F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
      } else {
        code = 0xFFFD;
      }
      if (code > 0xFFFF) {
        code -= 0x10000;
        out += String.fromCharCode(0xD800 + (code >> 10), 0xDC00 + (code & 0x3FF));
      } else {
        out += String.fromCharCode(code);
      }
    }
    return out;
  }

  function buildHuffman(lengths, count) {
    var counts = new Uint16Array(16);
    var i;
    for (i = 0; i < count; i += 1) {
      var len = lengths[i] | 0;
      if (len > 15) throw new Error('压缩数据损坏（Huffman 码长越界）');
      counts[len] += 1;
    }
    counts[0] = 0;
    var offsets = new Uint16Array(16);
    var total = 0;
    for (i = 1; i < 16; i += 1) {
      offsets[i] = total;
      total += counts[i];
    }
    var symbols = new Uint16Array(total);
    for (i = 0; i < count; i += 1) {
      var l = lengths[i] | 0;
      if (l) symbols[offsets[l]++] = i;
    }
    return { counts: counts, symbols: symbols };
  }

  function inflateRaw(data) {
    var input = data instanceof Uint8Array ? data : new Uint8Array(data);
    var pos = 0;
    var bitBuffer = 0;
    var bitCount = 0;

    function readBit() {
      if (bitCount === 0) {
        if (pos >= input.length) throw new Error('压缩数据不完整');
        bitBuffer = input[pos++];
        bitCount = 8;
      }
      var bit = bitBuffer & 1;
      bitBuffer >>= 1;
      bitCount -= 1;
      return bit;
    }

    function readBits(n) {
      var value = 0;
      for (var i = 0; i < n; i += 1) value |= readBit() << i;
      return value;
    }

    function decodeSymbol(tree) {
      var code = 0;
      var first = 0;
      var index = 0;
      for (var len = 1; len <= 15; len += 1) {
        code |= readBit();
        var count = tree.counts[len];
        if (code - count < first) return tree.symbols[index + (code - first)];
        index += count;
        first += count;
        first <<= 1;
        code <<= 1;
      }
      throw new Error('压缩数据损坏（无效的 Huffman 编码）');
    }

    var capacity = Math.max(1024, input.length * 3);
    var output = new Uint8Array(capacity);
    var outLength = 0;

    function ensure(extra) {
      if (outLength + extra <= output.length) return;
      var nextSize = Math.max(output.length * 2, outLength + extra);
      var next = new Uint8Array(nextSize);
      next.set(output.subarray(0, outLength));
      output = next;
    }

    function putByte(value) {
      ensure(1);
      output[outLength++] = value & 0xFF;
    }

    function putBytes(source, start, length) {
      ensure(length);
      output.set(source.subarray(start, start + length), outLength);
      outLength += length;
    }

    var fixedLit = null;
    var fixedDist = null;

    while (true) {
      var finalBlock = readBit();
      var blockType = readBits(2);

      if (blockType === 0) {
        bitBuffer = 0;
        bitCount = 0;
        if (pos + 4 > input.length) throw new Error('压缩数据不完整（stored block）');
        var length = input[pos] | (input[pos + 1] << 8);
        var nlength = input[pos + 2] | (input[pos + 3] << 8);
        pos += 4;
        if ((length ^ 0xFFFF) !== nlength) throw new Error('压缩数据损坏（stored block 长度校验失败）');
        if (pos + length > input.length) throw new Error('压缩数据不完整（stored block 数据不足）');
        putBytes(input, pos, length);
        pos += length;
      } else if (blockType === 1 || blockType === 2) {
        var litTree;
        var distTree;
        if (blockType === 1) {
          if (!fixedLit) {
            var fixedLengths = new Uint8Array(288);
            for (var fi = 0; fi < 144; fi += 1) fixedLengths[fi] = 8;
            for (var fj = 144; fj < 256; fj += 1) fixedLengths[fj] = 9;
            for (var fk = 256; fk < 280; fk += 1) fixedLengths[fk] = 7;
            for (var fl = 280; fl < 288; fl += 1) fixedLengths[fl] = 8;
            fixedLit = buildHuffman(fixedLengths, 288);
            var fixedDistLengths = new Uint8Array(32);
            for (var fd = 0; fd < 32; fd += 1) fixedDistLengths[fd] = 5;
            fixedDist = buildHuffman(fixedDistLengths, 32);
          }
          litTree = fixedLit;
          distTree = fixedDist;
        } else {
          var hlit = readBits(5) + 257;
          var hdist = readBits(5) + 1;
          var hclen = readBits(4) + 4;
          if (hlit > 286 || hdist > 30) throw new Error('压缩数据损坏（动态 Huffman 头越界）');
          var codeLengths = new Uint8Array(19);
          for (var ci = 0; ci < hclen; ci += 1) codeLengths[CODE_LENGTH_ORDER[ci]] = readBits(3);
          var codeTree = buildHuffman(codeLengths, 19);
          var lengths = new Uint8Array(hlit + hdist);
          var li = 0;
          while (li < lengths.length) {
            var sym = decodeSymbol(codeTree);
            if (sym < 16) {
              lengths[li++] = sym;
            } else if (sym === 16) {
              if (li === 0) throw new Error('压缩数据损坏（重复码缺少前值）');
              var repeat = readBits(2) + 3;
              var prev = lengths[li - 1];
              if (li + repeat > lengths.length) throw new Error('压缩数据损坏（重复码越界）');
              while (repeat--) lengths[li++] = prev;
            } else if (sym === 17) {
              var repeatZero = readBits(3) + 3;
              if (li + repeatZero > lengths.length) throw new Error('压缩数据损坏（零重复码越界）');
              while (repeatZero--) lengths[li++] = 0;
            } else if (sym === 18) {
              var repeatLong = readBits(7) + 11;
              if (li + repeatLong > lengths.length) throw new Error('压缩数据损坏（长零重复码越界）');
              while (repeatLong--) lengths[li++] = 0;
            } else {
              throw new Error('压缩数据损坏（非法码长符号）');
            }
          }
          var litLengths = lengths.subarray(0, hlit);
          var distLengths = lengths.subarray(hlit, hlit + hdist);
          litTree = buildHuffman(litLengths, hlit);
          distTree = buildHuffman(distLengths, hdist);
        }

        while (true) {
          var symbol = decodeSymbol(litTree);
          if (symbol < 256) {
            putByte(symbol);
          } else if (symbol === 256) {
            break;
          } else {
            var lengthCode = symbol - 257;
            if (lengthCode < 0 || lengthCode >= LENGTH_BASE.length) throw new Error('压缩数据损坏（非法长度码）');
            var copyLength = LENGTH_BASE[lengthCode] + (LENGTH_EXTRA[lengthCode] ? readBits(LENGTH_EXTRA[lengthCode]) : 0);
            var distSymbol = decodeSymbol(distTree);
            if (distSymbol < 0 || distSymbol >= DIST_BASE.length) throw new Error('压缩数据损坏（非法距离码）');
            var distance = DIST_BASE[distSymbol] + (DIST_EXTRA[distSymbol] ? readBits(DIST_EXTRA[distSymbol]) : 0);
            if (distance > outLength) throw new Error('压缩数据损坏（回溯距离超出已解压数据）');
            for (var copyIndex = 0; copyIndex < copyLength; copyIndex += 1) {
              putByte(output[outLength - distance]);
            }
          }
        }
      } else {
        throw new Error('压缩数据损坏（未知的 DEFLATE 块类型）');
      }

      if (finalBlock) break;
    }

    return output.slice(0, outLength);
  }

  function readU16(bytes, offset) {
    return bytes[offset] | (bytes[offset + 1] << 8);
  }

  function readU32(bytes, offset) {
    return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
  }

  function unzip(input) {
    var bytes;
    if (input instanceof Uint8Array) bytes = input;
    else if (input instanceof ArrayBuffer) bytes = new Uint8Array(input);
    else if (input && ArrayBuffer.isView(input)) bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    else throw new Error('文件内容不是二进制数据');

    var eocd = -1;
    var minOffset = Math.max(0, bytes.length - 22 - 65535);
    for (var i = bytes.length - 22; i >= minOffset; i -= 1) {
      if (readU32(bytes, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('不是有效的 ZIP/XLSX 文件（未找到中央目录）');

    var entryCount = readU16(bytes, eocd + 10);
    var centralSize = readU32(bytes, eocd + 12);
    var centralOffset = readU32(bytes, eocd + 16);
    if (entryCount === 0xFFFF || centralSize === 0xFFFFFFFF || centralOffset === 0xFFFFFFFF) {
      throw new Error('暂不支持 ZIP64 格式的 Excel 文件');
    }
    if (centralOffset + centralSize > bytes.length) throw new Error('ZIP 中央目录超出文件范围');

    var files = new Map();
    var cursor = centralOffset;
    for (var entry = 0; entry < entryCount; entry += 1) {
      if (cursor + 46 > bytes.length || readU32(bytes, cursor) !== 0x02014b50) {
        throw new Error('ZIP 中央目录损坏');
      }
      var flags = readU16(bytes, cursor + 8);
      var method = readU16(bytes, cursor + 10);
      var compressedSize = readU32(bytes, cursor + 20);
      var uncompressedSize = readU32(bytes, cursor + 24);
      var nameLength = readU16(bytes, cursor + 28);
      var extraLength = readU16(bytes, cursor + 30);
      var commentLength = readU16(bytes, cursor + 32);
      var localOffset = readU32(bytes, cursor + 42);
      if (flags & 0x0001) throw new Error('不支持加密的 Excel 文件');
      if (cursor + 46 + nameLength + extraLength + commentLength > bytes.length) throw new Error('ZIP 中央目录条目损坏');
      var nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
      var name = decodeUtf8(nameBytes).replace(/\\/g, '/');
      cursor += 46 + nameLength + extraLength + commentLength;
      if (!name || name.charAt(name.length - 1) === '/') continue;
      if (localOffset + 30 > bytes.length || readU32(bytes, localOffset) !== 0x04034b50) {
        throw new Error('ZIP 本地文件头损坏：' + name);
      }
      var localNameLength = readU16(bytes, localOffset + 26);
      var localExtraLength = readU16(bytes, localOffset + 28);
      var dataStart = localOffset + 30 + localNameLength + localExtraLength;
      var dataEnd = dataStart + compressedSize;
      if (dataEnd > bytes.length) throw new Error('ZIP 条目数据不完整：' + name);
      var compressed = bytes.subarray(dataStart, dataEnd);
      var content;
      if (method === 0) content = compressed.slice();
      else if (method === 8) content = inflateRaw(compressed);
      else throw new Error('不支持的 ZIP 压缩方式（method=' + method + '）：' + name);
      if (content.length !== uncompressedSize && uncompressedSize !== 0) {
        // Stored/deflated size mismatch means the archive is malformed.
        throw new Error('ZIP 条目解压长度与目录不一致：' + name);
      }
      files.set(name, content);
    }
    return files;
  }

  // ------------------------------------------------------------------------
  // XML reading (values only; no DOM/DOMParser dependency)
  // ------------------------------------------------------------------------

  function xmlUnescape(text) {
    return String(text === null || text === undefined ? '' : text).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (whole, code) {
      if (code === 'amp') return '&';
      if (code === 'lt') return '<';
      if (code === 'gt') return '>';
      if (code === 'quot') return '"';
      if (code === 'apos') return "'";
      if (code.charAt(0) === '#') {
        var num = code.charAt(1).toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        if (Number.isFinite(num) && num >= 0 && num <= 0x10FFFF) {
          try { return String.fromCodePoint(num); } catch (error) { return ''; }
        }
      }
      return whole;
    });
  }

  function parseAttrs(text) {
    var attrs = {};
    var re = /([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    var m;
    while ((m = re.exec(text || ''))) attrs[m[1]] = xmlUnescape(m[2] !== undefined ? m[2] : m[3]);
    return attrs;
  }

  function extractTextRuns(xml) {
    var source = String(xml || '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
    var parts = [];
    var re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    var m;
    while ((m = re.exec(source))) parts.push(xmlUnescape(m[1]));
    return parts.join('');
  }

  function parseSharedStrings(xml) {
    var out = [];
    if (!xml) return out;
    var re = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
    var m;
    while ((m = re.exec(xml))) out.push(extractTextRuns(m[1]));
    return out;
  }

  function colToIndex(letters) {
    var value = 0;
    var text = String(letters || '').toUpperCase();
    for (var i = 0; i < text.length; i += 1) {
      var code = text.charCodeAt(i) - 64;
      if (code < 1 || code > 26) return 0;
      value = value * 26 + code;
    }
    return value;
  }

  function indexToCol(index) {
    var n = index;
    var text = '';
    while (n > 0) {
      var rem = (n - 1) % 26;
      text = String.fromCharCode(65 + rem) + text;
      n = Math.floor((n - 1) / 26);
    }
    return text;
  }

  function cellAddress(col, row) {
    return indexToCol(col) + row;
  }

  function parseCellBody(body, attrs, shared) {
    var type = attrs.t || '';
    var hasFormula = false;
    var formula = '';
    var formulaMatch = body.match(/<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/);
    if (formulaMatch) {
      hasFormula = true;
      formula = xmlUnescape(formulaMatch[2] || '');
    }
    var value = '';
    if (type === 'inlineStr') {
      var isMatch = body.match(/<is\b[^>]*>([\s\S]*?)<\/is>/);
      value = extractTextRuns(isMatch ? isMatch[1] : body);
    } else {
      var vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
      var raw = vMatch ? xmlUnescape(vMatch[1]) : '';
      if (type === 's') {
        var sharedIndex = parseInt(raw, 10);
        value = Number.isInteger(sharedIndex) && shared[sharedIndex] !== undefined ? shared[sharedIndex] : '';
      } else if (type === 'b') {
        value = raw === '1' ? 'true' : (raw === '0' ? 'false' : raw);
      } else {
        value = raw;
      }
    }
    return { value: value, hasFormula: hasFormula, formula: formula, type: type };
  }

  function makeSheet(name, grid, maxRow, maxCol) {
    return {
      name: name,
      grid: grid,
      maxRow: maxRow,
      maxCol: maxCol,
      cell: function (col, row) {
        var line = grid[row];
        return line ? (line[col] || null) : null;
      },
      text: function (col, row) {
        var found = this.cell(col, row);
        return found ? found.value : '';
      },
      trimmed: function (col, row) {
        return trim(this.text(col, row));
      },
      hasContent: function (col, row) {
        var found = this.cell(col, row);
        return Boolean(found && trim(found.value) !== '');
      },
    };
  }

  function parseSheetXml(xml, shared) {
    var grid = Object.create(null);
    var maxRow = 0;
    var maxCol = 0;
    var rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
    var previousRow = 0;
    var rowMatch;
    while ((rowMatch = rowRe.exec(xml))) {
      var rowAttrs = parseAttrs(rowMatch[1] || '');
      var rowNum = parseInt(rowAttrs.r, 10);
      if (!Number.isFinite(rowNum) || rowNum <= 0) rowNum = previousRow + 1;
      previousRow = rowNum;
      var rowBody = rowMatch[2];
      if (rowBody === undefined || rowBody === '') continue;
      var cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      var cellMatch;
      var previousCol = 0;
      while ((cellMatch = cellRe.exec(rowBody))) {
        var cellAttrs = parseAttrs(cellMatch[1] || '');
        var ref = cellAttrs.r || '';
        var col = 0;
        var cellRow = rowNum;
        var refMatch = String(ref).match(/^\$?([A-Za-z]+)\$?(\d+)$/);
        if (refMatch) {
          col = colToIndex(refMatch[1]);
          cellRow = parseInt(refMatch[2], 10) || rowNum;
        } else {
          col = previousCol + 1;
        }
        if (!col) col = previousCol + 1;
        previousCol = col;
        var parsed = parseCellBody(cellMatch[2] || '', cellAttrs, shared);
        if (parsed.value === '' && !parsed.hasFormula) continue;
        if (!grid[cellRow]) grid[cellRow] = Object.create(null);
        grid[cellRow][col] = parsed;
        if (cellRow > maxRow) maxRow = cellRow;
        if (col > maxCol) maxCol = col;
      }
    }
    return makeSheet('', grid, maxRow, maxCol);
  }

  function normalizeZipPath(path) {
    var parts = String(path || '').replace(/\\/g, '/').split('/');
    var out = [];
    for (var i = 0; i < parts.length; i += 1) {
      var part = parts[i];
      if (!part || part === '.') continue;
      if (part === '..') out.pop();
      else out.push(part);
    }
    return out.join('/');
  }

  function resolveWorkbookTarget(target) {
    var value = String(target || '').replace(/\\/g, '/');
    if (!value) return '';
    if (value.charAt(0) === '/') return normalizeZipPath(value.slice(1));
    if (/^xl\//i.test(value)) return normalizeZipPath(value);
    return normalizeZipPath('xl/' + value);
  }

  function readWorkbookSheetDefs(files, sharedUnused) {
    var workbookBytes = files.get('xl/workbook.xml');
    if (!workbookBytes) throw new Error('缺少工作簿定义（xl/workbook.xml）');
    var workbookXml = decodeUtf8(workbookBytes);
    var rels = {};
    var relsBytes = files.get('xl/_rels/workbook.xml.rels');
    if (relsBytes) {
      var relsXml = decodeUtf8(relsBytes);
      var relRe = /<Relationship\b([^>]*?)(?:\/>|>[\s\S]*?<\/Relationship>)/g;
      var relMatch;
      while ((relMatch = relRe.exec(relsXml))) {
        var relAttrs = parseAttrs(relMatch[1] || '');
        if (relAttrs.Id && relAttrs.Target) rels[relAttrs.Id] = relAttrs.Target;
      }
    }
    var defs = [];
    var sheetRe = /<sheet\b([^>]*?)(?:\/>|>[\s\S]*?<\/sheet>)/g;
    var sheetMatch;
    while ((sheetMatch = sheetRe.exec(workbookXml))) {
      var attrs = parseAttrs(sheetMatch[1] || '');
      if (!attrs.name) continue;
      var relId = attrs['r:id'] || attrs['id'] || '';
      var target = relId && rels[relId] ? rels[relId] : '';
      var targetPath = resolveWorkbookTarget(target);
      if (!targetPath || !files.has(targetPath)) {
        var fallback = 'xl/worksheets/sheet' + (attrs.sheetId || (defs.length + 1)) + '.xml';
        if (files.has(fallback)) targetPath = fallback;
      }
      defs.push({ name: attrs.name, path: targetPath, sheetId: attrs.sheetId || '' });
    }
    return defs;
  }

  // ------------------------------------------------------------------------
  // Cell helpers
  // ------------------------------------------------------------------------

  function parseNumericCell(cell) {
    if (!cell) return { empty: true, value: 0, raw: '' };
    var raw = trim(cell.value);
    if (raw === '') return { empty: true, value: 0, raw: '' };
    if (!/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?$/.test(raw)) {
      return { empty: false, invalid: true, raw: raw };
    }
    var value = Number(raw);
    if (!Number.isFinite(value)) return { empty: false, invalid: true, raw: raw };
    return { empty: false, value: value, raw: raw };
  }

  function numericWarning(warnings, sheetName, col, row, cell, reason) {
    warnings.add(sheetName, cellAddress(col, row), reason, trim(cell && cell.value));
  }

  function scanExtras(sheet, predicate) {
    var found = [];
    for (var row = 1; row <= sheet.maxRow; row += 1) {
      for (var col = 1; col <= sheet.maxCol; col += 1) {
        var cell = sheet.cell(col, row);
        if (!cell) continue;
        var raw = trim(cell.value);
        if (raw === '') continue;
        if (!predicate(col, row, cell)) continue;
        found.push({ cell: cellAddress(col, row), preview: raw });
      }
    }
    return found;
  }

  // ------------------------------------------------------------------------
  // Sheet parsers
  // ------------------------------------------------------------------------

  function parseBasicSheet(sheet, fileName, warnings, idGen) {
    var anchors = [
      { col: 2, row: 2, label: '姓名', field: 'name' },
      { col: 2, row: 5, label: '玩家', field: 'player' },
      { col: 2, row: 10, label: '职业', field: 'cls' },
      { col: 2, row: 12, label: '等级', field: 'level' },
    ];
    var valid = {};
    for (var a = 0; a < anchors.length; a += 1) {
      var anchor = anchors[a];
      var actual = sheet.trimmed(anchor.col, anchor.row);
      valid[anchor.field] = actual === anchor.label;
      if (!valid[anchor.field]) {
        warnings.add('基础', cellAddress(anchor.col, anchor.row), '表头锚点不匹配（应为「' + anchor.label + '」），对应字段已丢弃', actual || '（空）');
      }
    }

    var baseName = String(fileName || '').replace(/^.*[\\/]/, '').replace(/\.xlsx$/i, '').trim() || '未命名角色';
    var profile = {
      name: valid.name ? trim(sheet.text(2, 3)) : '',
      player: valid.player ? trim(sheet.text(3, 5)) : '',
      gender: trim(sheet.text(3, 6)),
      race: trim(sheet.text(3, 7)),
      age: trim(sheet.text(3, 8)),
      origin: trim(sheet.text(3, 9)),
      cls: valid.cls ? trim(sheet.text(3, 10)) : '',
      subclass: trim(sheet.text(3, 11)),
      level: null,
      role1: trim(sheet.text(3, 13)),
      role2: trim(sheet.text(3, 14)),
      appearance: trim(sheet.text(4, 3)),
      background: trim(sheet.text(2, 17)),
    };
    if (!profile.name) profile.name = baseName;

    if (valid.level) {
      var levelRaw = trim(sheet.text(3, 12));
      if (levelRaw !== '') {
        if (/^\d+$/.test(levelRaw)) {
          var levelNumber = Number(levelRaw);
          if (levelNumber >= 1 && levelNumber <= 99) profile.level = levelNumber;
          else warnings.add('基础', 'C12', '等级超出有效范围（应为 1–99 的正整数），已丢弃并按未定级导入', levelRaw);
        } else {
          warnings.add('基础', 'C12', '等级不是正整数，已丢弃并按未定级导入', levelRaw);
        }
      }
    }

    var journal = [];
    var journalHeaderOk = sheet.trimmed(7, 2) === '经历' && sheet.trimmed(8, 2) === '收获';
    if (!journalHeaderOk) {
      warnings.add('基础', 'G2/H2', '经历/收获表头锚点不匹配（应为「经历」「收获」），已丢弃冒险记录区', trim(sheet.text(7, 2)) + ' / ' + trim(sheet.text(8, 2)));
    } else {
      var maxRow = sheet.maxRow;
      for (var row = 3; row <= maxRow; row += 1) {
        var event = trim(sheet.text(7, row));
        var gain = trim(sheet.text(8, row));
        if (!event && !gain) continue;
        journal.push({ id: idGen('journal'), event: event, gain: gain });
      }
    }
    return { profile: profile, journal: journal };
  }

  function parseMainDataSheet(sheet, warnings, idGen) {
    var knowledgeHeaders = [
      { col: 2, label: '知识' }, { col: 3, label: '知识等级' }, { col: 4, label: '熟练度' },
      { col: 5, label: '知识' }, { col: 6, label: '知识等级' }, { col: 7, label: '熟练度' },
    ];
    var knowledgeHeaderOk = true;
    for (var h = 0; h < knowledgeHeaders.length; h += 1) {
      var expected = knowledgeHeaders[h];
      var actual = sheet.trimmed(expected.col, 24);
      if (actual !== expected.label) {
        knowledgeHeaderOk = false;
        warnings.add('主要数据', cellAddress(expected.col, 24), '知识区表头锚点不匹配（应为「' + expected.label + '」），已丢弃知识区', actual || '（空）');
      }
    }

    var overrides = [];
    var ranges = [
      { r1: 3, r2: 9, c1: 3, c2: 4 },
      { r1: 3, r2: 9, c1: 7, c2: 7 },
      { r1: 12, r2: 12, c1: 6, c2: 6 },
      { r1: 14, r2: 14, c1: 6, c2: 6 },
      { r1: 19, r2: 19, c1: 3, c2: 3 },
      { r1: 19, r2: 19, c1: 5, c2: 5 },
      { r1: 19, r2: 19, c1: 7, c2: 7 },
      { r1: 21, r2: 22, c1: 3, c2: 8 },
    ];
    for (var rangeIndex = 0; rangeIndex < ranges.length; rangeIndex += 1) {
      var range = ranges[rangeIndex];
      for (var r = range.r1; r <= range.r2; r += 1) {
        for (var c = range.c1; c <= range.c2; c += 1) {
          var cell = sheet.cell(c, r);
          if (!cell || cell.hasFormula) continue;
          var raw = trim(cell.value);
          if (raw === '') continue;
          var numeric = Number(raw);
          if (Number.isFinite(numeric) && numeric === 0) continue;
          overrides.push({ cell: cellAddress(c, r), preview: raw });
        }
      }
    }
    addAggregatedWarning(warnings, '主要数据', overrides, '原公式区域被手写内容覆盖，已丢弃（属性数值以「属性详细」为准）');

    var knowledge = [];
    if (knowledgeHeaderOk) {
      var maxRow = sheet.maxRow;
      var groups = [[2, 3, 4], [5, 6, 7]];
      for (var row = 25; row <= maxRow; row += 1) {
        for (var g = 0; g < groups.length; g += 1) {
          var cols = groups[g];
          var name = trim(sheet.text(cols[0], row));
          var levelText = trim(sheet.text(cols[1], row));
          var profCell = sheet.cell(cols[2], row);
          var profRaw = trim(profCell && profCell.value);
          if (!name && !levelText && !profRaw) continue;
          var proficiency = 0;
          if (profRaw !== '') {
            var parsedProf = parseNumericCell(profCell);
            if (parsedProf.invalid) {
              warnings.add('主要数据', cellAddress(cols[2], row), '知识熟练度不是有效数字，已丢弃该数值', parsedProf.raw);
            } else if (!parsedProf.empty) {
              proficiency = parsedProf.value;
            }
          }
          knowledge.push({ id: idGen('knowledge'), name: name, level: levelText, proficiency: proficiency });
        }
      }
    }
    return { knowledge: knowledge };
  }

  function parseAttributesSheet(sheet, warnings, idGen) {
    var attributes = {};
    for (var a = 0; a < ATTR_DEFS.length; a += 1) {
      var def = ATTR_DEFS[a];
      var odd = def.odd;
      var even = odd + 1;
      var block = { talentItems: [], extraItems: [] };
      attributes[def.key] = block;
      var anchor = sheet.trimmed(2, odd);
      if (anchor !== def.label + '天赋' && anchor !== def.label) {
        warnings.add('属性详细', cellAddress(2, odd), '属性块锚点「' + def.label + '天赋」缺失或被改动，已丢弃该块', anchor || '（空）');
        continue;
      }

      var seedCell = sheet.cell(4, even);
      var seedParsed = parseNumericCell(seedCell);
      var seedValue = 0;
      if (seedParsed.invalid) {
        warnings.add('属性详细', cellAddress(4, even), '初始属性数值不是有效数字，已丢弃该值（按 0 处理）', seedParsed.raw);
      } else if (!seedParsed.empty) {
        seedValue = seedParsed.value;
      }
      block.talentItems.push({ id: idGen('talent'), name: '初始' + def.label, value: seedValue, fixed: true });

      for (var col = 5; col <= sheet.maxCol; col += 1) {
        var talentCell = sheet.cell(col, even);
        if (!talentCell || trim(talentCell.value) === '') continue;
        var talentParsed = parseNumericCell(talentCell);
        if (talentParsed.invalid) {
          warnings.add('属性详细', cellAddress(col, even), '天赋数值不是有效数字，已丢弃该条目', talentParsed.raw);
          continue;
        }
        var talentName = sheet.trimmed(col, odd) || (def.label + '天赋' + (col - 4));
        block.talentItems.push({ id: idGen('talent'), name: talentName, value: talentParsed.value, fixed: false });
      }

      var extraOdd = odd + 2;
      var extraEven = even + 2;
      for (var extraCol = 5; extraCol <= sheet.maxCol; extraCol += 1) {
        var extraCell = sheet.cell(extraCol, extraEven);
        if (!extraCell || trim(extraCell.value) === '') continue;
        var extraParsed = parseNumericCell(extraCell);
        if (extraParsed.invalid) {
          warnings.add('属性详细', cellAddress(extraCol, extraEven), '属性增减数值不是有效数字，已丢弃该条目', extraParsed.raw);
          continue;
        }
        var extraName = sheet.trimmed(extraCol, extraOdd) || (def.label + '属性增减' + (extraCol - 4));
        block.extraItems.push({ id: idGen('attr'), name: extraName, value: extraParsed.value });
      }
    }

    function collectBlock(odd, even, key, label, warnings, idGen) {
      var items = [];
      var anchor = sheet.trimmed(2, odd);
      if (anchor !== label) {
        warnings.add('属性详细', cellAddress(2, odd), '属性块锚点「' + label + '」缺失或被改动，已丢弃该块', anchor || '（空）');
        return items;
      }
      for (var col = 4; col <= sheet.maxCol; col += 1) {
        var cell = sheet.cell(col, even);
        if (!cell || trim(cell.value) === '') continue;
        var parsed = parseNumericCell(cell);
        if (parsed.invalid) {
          warnings.add('属性详细', cellAddress(col, even), '属性数值不是有效数字，已丢弃该条目', parsed.raw);
          continue;
        }
        var name = sheet.trimmed(col, odd) || (label + (items.length + 1));
        void key;
        items.push({ id: idGen('stat'), name: name, value: parsed.value });
      }
      return items;
    }

    var extraHp = collectBlock(37, 38, 'extraHp', '额外生命', warnings, idGen);
    var extraSp = collectBlock(39, 40, 'extraSp', '额外精神力', warnings, idGen);
    var special = {};
    for (var s = 0; s < SPECIAL_DEFS.length; s += 1) {
      var specialDef = SPECIAL_DEFS[s];
      special[specialDef.key] = collectBlock(specialDef.odd, specialDef.odd + 1, specialDef.key, specialDef.label, warnings, idGen);
    }

    var customAttrs = [];
    for (var customIndex = 0; customIndex < 7; customIndex += 1) {
      var customOdd = 75 + customIndex * 2;
      var customEven = customOdd + 1;
      var customName = sheet.trimmed(2, customOdd) || ('自定义属性' + (customIndex + 1));
      var customItems = [];
      for (var customCol = 4; customCol <= sheet.maxCol; customCol += 1) {
        var customCell = sheet.cell(customCol, customEven);
        if (!customCell || trim(customCell.value) === '') continue;
        var customParsed = parseNumericCell(customCell);
        if (customParsed.invalid) {
          warnings.add('属性详细', cellAddress(customCol, customEven), '自定义属性数值不是有效数字，已丢弃该条目', customParsed.raw);
          continue;
        }
        var customSource = sheet.trimmed(customCol, customOdd) || (customName + '来源' + (customItems.length + 1));
        customItems.push({ id: idGen('stat'), name: customSource, value: customParsed.value });
      }
      customAttrs.push({ name: customName, items: customItems });
    }

    var extras = scanExtras(sheet, function (col, row) { void col; return row >= 90; });
    addAggregatedWarning(warnings, '属性详细', extras, '第 89 行之后的非标准内容已丢弃');

    return {
      attributes: attributes,
      extraHp: extraHp,
      extraSp: extraSp,
      special: special,
      customAttrs: customAttrs,
    };
  }

  function parseSkillsSheet(sheet, profile, warnings, idGen, skillTools) {
    var skills = [];
    var anchors = [
      [2, 2, '技能'], [3, 2, '效果'], [4, 2, '备注'],
      [5, 2, '技能'], [6, 2, '效果'], [7, 2, '备注'],
    ];
    var headerOk = true;
    for (var h = 0; h < anchors.length; h += 1) {
      var anchor = anchors[h];
      var actual = sheet.trimmed(anchor[0], anchor[1]);
      if (actual !== anchor[2]) {
        headerOk = false;
        warnings.add('技能与职业核心', cellAddress(anchor[0], anchor[1]), '技能区表头锚点不匹配（应为「' + anchor[2] + '」），已丢弃技能区', actual || '（空）');
      }
    }

    if (headerOk) {
      var groups = [
        { nameCol: 2, effectCol: 3, noteCol: 4 },
        { nameCol: 5, effectCol: 6, noteCol: 7 },
      ];
      var clsCode = CLASS_CODE_BY_NAME[trim(profile.cls)] || '';
      var canDetect = skillTools && typeof skillTools.detectProfession === 'function';
      var canParse = skillTools && typeof skillTools.parseSkillText === 'function';
      for (var row = 3; row <= 13; row += 1) {
        for (var g = 0; g < groups.length; g += 1) {
          var group = groups[g];
          var name = trim(sheet.text(group.nameCol, row));
          var effect = trim(sheet.text(group.effectCol, row));
          var note = trim(sheet.text(group.noteCol, row));
          if (!name && !effect && !note) continue;
          var address = cellAddress(group.nameCol, row);
          var raw = [name, effect].filter(Boolean).join('\n');
          if (!raw.trim()) {
            warnings.add('技能与职业核心', address, '技能条目缺少可解析的名称或效果，已丢弃', note);
            continue;
          }
          if (!canParse) {
            warnings.add('技能与职业核心', address, '缺少技能解析工具，无法识别该条目，已丢弃', raw);
            continue;
          }
          var detected = canDetect ? skillTools.detectProfession(raw) : null;
          var code = '';
          if (detected && detected.code && detected.score >= 2) code = detected.code;
          else if (clsCode) code = clsCode;
          if (!code) {
            warnings.add('技能与职业核心', address, '无法识别为六职业标准技能，已丢弃', raw);
            continue;
          }
          var parsed = null;
          try {
            parsed = skillTools.parseSkillText(raw, code);
          } catch (error) {
            parsed = null;
          }
          var professionOk = parsed && SKILL_CODES.indexOf(parsed.professionCode) >= 0;
          var fields = parsed && parsed.fields && typeof parsed.fields === 'object' ? parsed.fields : {};
          var hasFieldContent = false;
          var fieldKeys = Object.keys(fields);
          for (var fi = 0; fi < fieldKeys.length; fi += 1) {
            if (trim(fields[fieldKeys[fi]]) !== '') { hasFieldContent = true; break; }
          }
          if (!professionOk || (!trim(parsed.name) && !hasFieldContent)) {
            warnings.add('技能与职业核心', address, '无法识别出有效的六职业标准技能内容，已丢弃', raw);
            continue;
          }
          var skill = {
            id: idGen('skill'),
            name: trim(parsed.name) || name,
            professionCode: parsed.professionCode,
            fields: fields,
            notes: note,
            favorite: false,
            equipped: true,
          };
          if (parsed.professionCode === 'yineng') skill.skillCategory = 'general';
          skills.push(skill);
        }
      }
    }

    var classCore = { description: trim(sheet.text(2, 15)) };
    var extras = scanExtras(sheet, function (col, row) { return row >= 27 || col >= 8; });
    addAggregatedWarning(warnings, '技能与职业核心', extras, '超出技能/职业核心标准区域的内容已丢弃');
    return { skills: skills, classCore: classCore };
  }

  function parseTraitsSheet(sheet, warnings, idGen) {
    var customTraits = [];
    var headerOk = sheet.trimmed(2, 2) === '故乡/种族';
    if (!headerOk) {
      warnings.add('故乡与职业特性', 'B2', '故乡/种族表头锚点不匹配（应为「故乡/种族」），已丢弃特性区', sheet.trimmed(2, 2) || '（空）');
    } else {
      var groups = [
        { nameCol: 2, effectCol: 3, noteCol: 4 },
        { nameCol: 5, effectCol: 6, noteCol: 7 },
      ];
      for (var row = 3; row <= 6; row += 1) {
        for (var g = 0; g < groups.length; g += 1) {
          var group = groups[g];
          var nameCell = sheet.cell(group.nameCol, row);
          var effectCell = sheet.cell(group.effectCol, row);
          var name = trim(sheet.text(group.nameCol, row));
          var effect = trim(sheet.text(group.effectCol, row));
          var note = trim(sheet.text(group.noteCol, row));
          if (!name && !effect && !note) continue;
          if ((nameCell && nameCell.hasFormula) || (effectCell && effectCell.hasFormula)) continue;
          customTraits.push({ id: idGen('trait'), name: name, effect: effect, note: note });
        }
      }
    }

    var autoRanges = [[8, 27], [30, 38], [42, 46]];
    var autoNotes = [];
    for (var ar = 0; ar < autoRanges.length; ar += 1) {
      for (var r = autoRanges[ar][0]; r <= autoRanges[ar][1]; r += 1) {
        var dText = trim(sheet.text(4, r));
        if (dText) autoNotes.push({ cell: 'D' + r, preview: dText });
        var gText = trim(sheet.text(7, r));
        if (gText) autoNotes.push({ cell: 'G' + r, preview: gText });
      }
    }
    addAggregatedWarning(warnings, '故乡与职业特性', autoNotes, '职业/子职业/战场职能特性由卡册自动计算，备注列内容已丢弃');

    var extras = scanExtras(sheet, function (col, row) { return row >= 47 || col >= 8; });
    addAggregatedWarning(warnings, '故乡与职业特性', extras, '超出故乡与职业特性标准区域的内容已丢弃');
    return { customTraits: customTraits };
  }

  function looksLikeKeyValueItem(text) {
    var lines = String(text || '').split(/\r?\n/).map(trim).filter(Boolean);
    if (lines.length < 2) return false;
    for (var i = 0; i < lines.length; i += 1) {
      if (/^[\[【(（]?[^:：\n]{1,14}[\]】)）]?\s*[:：]/.test(lines[i])) return true;
    }
    return false;
  }

  function makeInventoryItem(name, description, itemTools, makeId) {
    var desc = String(description || '').trim();
    var tools = itemTools || {};
    var idFactory = function (prefix) { return makeId(prefix || 'item'); };
    if (!desc) {
      if (typeof tools.createBlankInventoryItem === 'function') {
        var blank = tools.createBlankInventoryItem(idFactory);
        if (blank) { blank.name = name; return blank; }
      }
      return { id: makeId('item'), name: name, description: '', formatCode: 'blank', activeColumns: [], quantity: 1, unit: '', quality: '', type: '', price: '', summary: '', effect: '', notes: '', fields: [] };
    }
    if (looksLikeKeyValueItem(desc) && typeof tools.parseItemText === 'function') {
      try {
        var parsed = tools.parseItemText((name ? name + '\n' : '') + desc, '', []);
        if (parsed && parsed.item) {
          var item = parsed.item;
          if (name) item.name = name;
          if (typeof tools.normalizeInventoryItem === 'function') return tools.normalizeInventoryItem(item, idFactory);
          return item;
        }
      } catch (error) { /* fall back to general item */ }
    }
    if (typeof tools.normalizeInventoryItem === 'function') {
      return tools.normalizeInventoryItem({ name: name, formatCode: 'general', effect: desc }, idFactory);
    }
    return { id: makeId('item'), name: name, description: desc, formatCode: 'general', quantity: 1, unit: '', quality: '', type: '', price: '', summary: '', effect: desc, notes: '', fields: [] };
  }

  function parseInventorySheet(sheet, warnings, idGen, itemTools) {
    var inventory = { backpack: [], warehouse: [] };
    var sides = [
      { key: 'backpack', headerCol: 5, header: '背包', groups: [[5, 6], [8, 9]] },
      { key: 'warehouse', headerCol: 12, header: '仓库', groups: [[12, 13], [15, 16]] },
    ];
    var makeId = function (prefix) { return idGen(prefix || 'item'); };
    for (var s = 0; s < sides.length; s += 1) {
      var side = sides[s];
      var actualHeader = sheet.trimmed(side.headerCol, 2);
      if (actualHeader !== side.header) {
        warnings.add('背包和仓库', cellAddress(side.headerCol, 2), '「' + side.header + '」表头锚点不匹配（应为「' + side.header + '」），已丢弃' + side.header + '区', actualHeader || '（空）');
        continue;
      }
      for (var row = 3; row <= sheet.maxRow; row += 1) {
        for (var g = 0; g < side.groups.length; g += 1) {
          var nameCol = side.groups[g][0];
          var descCol = side.groups[g][1];
          var name = trim(sheet.text(nameCol, row));
          var desc = trim(sheet.text(descCol, row));
          if (!name && !desc) continue;
          inventory[side.key].push(makeInventoryItem(name, desc, itemTools, makeId));
        }
      }
    }
    var extras = scanExtras(sheet, function (col) { return col >= 18; });
    addAggregatedWarning(warnings, '背包和仓库', extras, '超出标准列（R 列及以后）的内容已丢弃');
    return { inventory: inventory };
  }

  function parseLedgerSheet(sheet, warnings, idGen) {
    var resources = [];
    for (var i = 0; i < RESOURCE_PAIRS.length; i += 1) {
      var pair = RESOURCE_PAIRS[i];
      var header = sheet.trimmed(pair.nameCol, 2);
      var headerOk = true;
      if (pair.exactHeader) headerOk = header === pair.exactHeader;
      else if (pair.keyword) headerOk = header !== '' && header.indexOf(pair.keyword) >= 0;
      else headerOk = true;
      var resourceName = pair.custom ? (header || pair.name) : pair.name;
      var entries = [];
      if (!headerOk) {
        warnings.add('账单', cellAddress(pair.nameCol, 2), '资源账单表头锚点不匹配（' + (pair.exactHeader ? '应为「' + pair.exactHeader + '」' : '应包含「' + pair.keyword + '」') + '），已丢弃该资源账本', header || '（空）');
      } else {
        for (var row = 4; row <= sheet.maxRow; row += 1) {
          var label = trim(sheet.text(pair.nameCol, row));
          var amountCell = sheet.cell(pair.amountCol, row);
          var amountRaw = trim(amountCell && amountCell.value);
          if (amountRaw === '') {
            // Empty rows and untouched template placeholder rows are ignored silently.
            if (!label || /^项目[123]$/.test(label)) continue;
            continue;
          }
          var parsed = parseNumericCell(amountCell);
          if (parsed.invalid) {
            warnings.add('账单', cellAddress(pair.amountCol, row), '账单金额不是有效数字，已丢弃该行', (label ? label + ' / ' : '') + parsed.raw);
            continue;
          }
          entries.push({ id: idGen('entry'), label: label, amount: parsed.value });
        }
      }
      resources.push({ id: pair.id, name: resourceName, entries: entries });
    }
    return { resources: resources };
  }

  function parseRelationsSheet(sheet, warnings, idGen) {
    var relations = { allies: [], grudges: [] };
    var alliesOk = sheet.trimmed(2, 2) === '人脉';
    if (!alliesOk) {
      warnings.add('人际关系', 'B2', '人脉表头锚点不匹配（应为「人脉」），已丢弃人脉区', sheet.trimmed(2, 2) || '（空）');
    }
    var grudgesOk = sheet.trimmed(7, 2) === '怨缠';
    if (!grudgesOk) {
      warnings.add('人际关系', 'G2', '怨缠表头锚点不匹配（应为「怨缠」），已丢弃怨缠区', sheet.trimmed(7, 2) || '（空）');
    }
    for (var row = 4; row <= sheet.maxRow; row += 1) {
      if (alliesOk) {
        var allyName = trim(sheet.text(2, row));
        var allyRelation = trim(sheet.text(3, row));
        var allySummary = trim(sheet.text(4, row));
        if (allyName || allyRelation || allySummary) {
          relations.allies.push({ id: idGen('relation'), name: allyName, relation: allyRelation, summary: allySummary });
        }
      }
      if (grudgesOk) {
        var grudgeName = trim(sheet.text(7, row));
        var grudgeRelation = trim(sheet.text(8, row));
        var grudgeSummary = trim(sheet.text(9, row));
        if (grudgeName || grudgeRelation || grudgeSummary) {
          relations.grudges.push({ id: idGen('relation'), name: grudgeName, relation: grudgeRelation, summary: grudgeSummary });
        }
      }
    }
    var extras = scanExtras(sheet, function (col) { return col >= 12; });
    addAggregatedWarning(warnings, '人际关系', extras, '超出 K 列的标准外内容已丢弃');
    return { relations: relations };
  }

  // ------------------------------------------------------------------------
  // Public entry point
  // ------------------------------------------------------------------------

  function resolveTools(options) {
    var opts = options || {};
    var skillTools = opts.skillTools || (root && root.SHIXI_SKILL_TOOLS) || null;
    var itemTools = opts.itemTools || (root && root.SHIXI_ITEM_TOOLS) || null;
    if (!skillTools && typeof require === 'function') {
      try { skillTools = require('./skill-tools.js'); } catch (error) { skillTools = null; }
    }
    if (!itemTools && typeof require === 'function') {
      try { itemTools = require('./item-tools.js'); } catch (error) { itemTools = null; }
    }
    return { skillTools: skillTools, itemTools: itemTools };
  }

  function parseXlsxCharacter(bufferOrUint8Array, options) {
    try {
      return parseXlsxCharacterInternal(bufferOrUint8Array, options || {});
    } catch (error) {
      if (error && error.isXlsxUserError) throw error;
      var message = error && error.message ? error.message : '文件内容无法解析';
      var wrapped = new Error(ERROR_PREFIX + message);
      wrapped.isXlsxUserError = true;
      throw wrapped;
    }
  }

  function parseXlsxCharacterInternal(bufferOrUint8Array, options) {
    var files = unzip(bufferOrUint8Array);
    var sharedXml = files.get('xl/sharedStrings.xml');
    var shared = parseSharedStrings(sharedXml ? decodeUtf8(sharedXml) : '');
    var defs = readWorkbookSheetDefs(files);
    var warnings = createWarnings();

    for (var d = 0; d < defs.length; d += 1) {
      if (ALL_SHEETS.indexOf(defs[d].name) < 0) {
        warnings.add(defs[d].name, '', '非标准工作表，已丢弃', '');
      }
    }

    var sheets = {};
    for (var i = 0; i < defs.length; i += 1) {
      var def = defs[i];
      if (ALL_SHEETS.indexOf(def.name) < 0) continue;
      if (READONLY_SHEETS[def.name]) continue;
      var bytes = files.get(def.path);
      if (!bytes) continue;
      var sheet = parseSheetXml(decodeUtf8(bytes), shared);
      sheet.name = def.name;
      sheets[def.name] = sheet;
    }

    var missing = [];
    for (var c = 0; c < CORE_SHEETS.length; c += 1) {
      if (!sheets[CORE_SHEETS[c]]) missing.push(CORE_SHEETS[c]);
    }
    if (missing.length) throw new Error('缺少核心工作表：' + missing.join('、'));

    var tools = resolveTools(options);
    var sequence = 0;
    var makeId = function (prefix) {
      sequence += 1;
      return 'xl_' + String(prefix || 'id') + '_' + sequence;
    };

    var basic = parseBasicSheet(sheets['基础'], options.fileName, warnings, makeId);
    var profile = basic.profile;
    var mainData = parseMainDataSheet(sheets['主要数据'], warnings, makeId);
    var attrData = parseAttributesSheet(sheets['属性详细'], warnings, makeId);
    var skillData = parseSkillsSheet(sheets['技能与职业核心'], profile, warnings, makeId, tools.skillTools);
    var traitData = parseTraitsSheet(sheets['故乡与职业特性'], warnings, makeId);
    var inventoryData = parseInventorySheet(sheets['背包和仓库'], warnings, makeId, tools.itemTools);
    var ledgerData = parseLedgerSheet(sheets['账单'], warnings, makeId);
    var relationData = parseRelationsSheet(sheets['人际关系'], warnings, makeId);

    var character = {
      app: 'shixi-codex',
      schema: 1,
      talentGrowth: { cls: profile.cls, baseLevel: profile.level || 1, choices: [] },
      profile: profile,
      journal: basic.journal,
      attributes: attrData.attributes,
      extraHp: attrData.extraHp,
      extraSp: attrData.extraSp,
      extraQi: [],
      special: attrData.special,
      customAttrs: attrData.customAttrs,
      knowledge: mainData.knowledge,
      skills: skillData.skills,
      classCore: skillData.classCore,
      customTraits: traitData.customTraits,
      featureNotes: {},
      inventory: inventoryData.inventory,
      resources: ledgerData.resources,
      relations: relationData.relations,
    };

    var talentCount = 0;
    var extraCount = 0;
    for (var ai = 0; ai < ATTR_DEFS.length; ai += 1) {
      var attrBlock = character.attributes[ATTR_DEFS[ai].key];
      talentCount += attrBlock.talentItems.length;
      extraCount += attrBlock.extraItems.length;
    }
    var specialCount = 0;
    for (var si = 0; si < SPECIAL_KEYS.length; si += 1) {
      specialCount += (character.special[SPECIAL_KEYS[si]] || []).length;
    }
    var customCount = 0;
    for (var ci = 0; ci < character.customAttrs.length; ci += 1) customCount += character.customAttrs[ci].items.length;
    var resourceEntryCount = 0;
    for (var ri = 0; ri < character.resources.length; ri += 1) resourceEntryCount += character.resources[ri].entries.length;

    var summary = {
      fileName: String(options.fileName || ''),
      name: profile.name,
      cls: profile.cls,
      level: profile.level,
      journal: character.journal.length,
      talentItems: talentCount,
      extraItems: extraCount,
      extraHp: character.extraHp.length,
      extraSp: character.extraSp.length,
      specials: specialCount,
      customAttrs: customCount,
      knowledge: character.knowledge.length,
      skills: character.skills.length,
      classCore: trim(character.classCore.description) !== '',
      classCoreLength: character.classCore.description.length,
      traits: character.customTraits.length,
      customTraits: character.customTraits.length,
      backpack: character.inventory.backpack.length,
      warehouse: character.inventory.warehouse.length,
      items: character.inventory.backpack.length + character.inventory.warehouse.length,
      resources: character.resources.filter(function (resource) { return resource.entries.length > 0; }).length,
      resourceEntries: resourceEntryCount,
      allies: character.relations.allies.length,
      grudges: character.relations.grudges.length,
      relations: character.relations.allies.length + character.relations.grudges.length,
      warnings: warnings.list.length,
    };

    return { character: character, summary: summary, warnings: warnings.list };
  }

  return {
    parseXlsxCharacter: parseXlsxCharacter,
    unzip: unzip,
    decodeUtf8: decodeUtf8,
    ALL_SHEETS: ALL_SHEETS,
    CORE_SHEETS: CORE_SHEETS,
  };
});
