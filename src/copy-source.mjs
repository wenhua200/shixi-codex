// Interface copy is read from the compact Markdown files under src/copy/.
// The old review files remain readable so existing tests and the one-shot
// migration can verify that no text was changed while the source moved.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_COPY_DIR = path.join(here, 'copy');

const PERIOD_ONLY = new Set(['A-14', 'B-05', 'PG-05', 'DT-02', 'DT-06', 'CC-02', 'LD-01', 'LD-28', 'MAG-17', 'IT-01', 'INV-04']);
const LEGACY_FINAL_LABEL = /^(?:现文\s*\/\s*)?(?:你的定稿|定稿)/;
const LEGACY_REVIEW_TITLE = /^#\s+时隙卡册 · 界面文案审阅稿\s*$/m;
const SECTION_BOUNDARY = /^#{2,3}\s+/;
const COPY_SECTION = /^###\s+/;
const COPY_ID = /^###\s+([A-Z][A-Z0-9-]+)/;
const BULLET_ENTRY = /^-\s+`([A-Z][A-Z0-9-]+)`\s*[：:]\s*(.*)$/;
const TEXT_FENCE_OPEN = /^```text\s*$/;
const TEXT_FENCE_CLOSE = /^```\s*$/;

function trimOuterBlankLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start] === '') start += 1;
  while (end > start && lines[end - 1] === '') end -= 1;
  return lines.slice(start, end);
}

function normalizeCompactBlock(raw) {
  let lines = trimOuterBlankLines(raw.split('\n'));
  const outer = lines.join('\n');
  if (outer === '' || outer === '【删除】' || outer === '（空）') return '';

  if (lines.length >= 2 && lines[0] === '```text' && lines[lines.length - 1] === '```') {
    lines = lines.slice(1, -1);
    let value = lines.join('\n');
    if (value === '' || value === '【删除】' || value === '（空）') return '';
    if (value.includes('\n')) {
      value = value.split('\n').filter(line => line !== '【删除】').join('\n');
    }
    return value;
  }

  if (outer.includes('\n')) {
    return outer.split('\n').filter(line => line !== '【删除】').join('\n');
  }
  return outer;
}

function compactSubheadIndexes(lines) {
  const indexes = [];
  let inTextFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (inTextFence) {
      if (TEXT_FENCE_CLOSE.test(line)) inTextFence = false;
    } else if (/^####\s+/.test(line)) {
      indexes.push(i);
    } else if (TEXT_FENCE_OPEN.test(line)) {
      inTextFence = true;
    }
  }
  return indexes;
}

function parseCompactSection(body) {
  const lines = body.split('\n');
  const subheads = compactSubheadIndexes(lines);
  if (!subheads.length) return [normalizeCompactBlock(body)];
  const blocks = [];
  for (let i = 0; i < subheads.length; i += 1) {
    const start = subheads[i] + 1;
    const end = i + 1 < subheads.length ? subheads[i + 1] : lines.length;
    blocks.push(normalizeCompactBlock(lines.slice(start, end).join('\n')));
  }
  return blocks;
}

/** @param {string} source @returns {Record<string,string[]>} */
export function parseCopyMarkdown(source) {
  const text = source.replace(/\r\n?/g, '\n');
  const copy = {};
  let current = null;
  let inTextFence = false;

  function addCopy(id, blocks) {
    if (Object.prototype.hasOwnProperty.call(copy, id)) {
      throw new Error(`Duplicate copy id: ${id}`);
    }
    copy[id] = blocks;
  }

  function closeSection() {
    if (!current) return;
    const id = current.id;
    const section = current.bodyLines.join('\n');
    current = null;

    // Old review drafts have one or more "你的定稿" labels. Keep their exact
    // extraction rules, including combined labels and PERIOD_ONLY punctuation.
    // LD-00 in the old review file is an editorial note with no final copy.
    const labels = [...section.matchAll(/\*\*([^*\n]+)\*\*/g)];
    const isFinalLabel = label => LEGACY_FINAL_LABEL.test(label.trim());
    if (labels.some(label => isFinalLabel(label[1]))) {
      const blocks = [];
      for (let li = 0; li < labels.length; li += 1) {
        if (!isFinalLabel(labels[li][1])) continue;
        const start = labels[li].index + labels[li][0].length;
        const end = li + 1 < labels.length ? labels[li + 1].index : section.length;
        const region = section.slice(start, end);
        const fencedBlocks = [...region.matchAll(/```text\n([\s\S]*?)\n```/g)];
        if (!fencedBlocks.length && region.includes('【删除】')) {
          blocks.push('');
          continue;
        }
        for (const match of fencedBlocks) {
          const raw = match[1].trimEnd();
          if (raw.trim() === '【删除】') {
            blocks.push('');
            continue;
          }
          let value = raw.split('\n').filter(line => line.trim() !== '【删除】').join('\n');
          if (PERIOD_ONLY.has(id)) value = value.replace(/；(?=\s*$)/gm, '。');
          blocks.push(value);
        }
      }
      if (blocks.length) addCopy(id, blocks);
      return;
    }

    if (id === 'LD-00' && LEGACY_REVIEW_TITLE.test(text)) return;
    addCopy(id, parseCompactSection(section));
  }

  for (const line of text.split('\n')) {
    const boundary = !inTextFence && SECTION_BOUNDARY.test(line);
    if (boundary) {
      closeSection();
      if (COPY_SECTION.test(line)) {
        const idMatch = COPY_ID.exec(line);
        if (idMatch) current = { id: idMatch[1], bodyLines: [] };
      }
    } else if (current) {
      current.bodyLines.push(line);
    } else if (!inTextFence) {
      const match = BULLET_ENTRY.exec(line);
      if (match) addCopy(match[1], [match[2].trimEnd()]);
    }

    if (!inTextFence) {
      if (TEXT_FENCE_OPEN.test(line)) inTextFence = true;
    } else if (TEXT_FENCE_CLOSE.test(line)) {
      inTextFence = false;
    }
  }
  closeSection();
  return copy;
}

/**
 * Read approved copy from a directory (all *.md files, ASCII filename order),
 * or from a path list. In a path list the first file is required and later
 * files are optional addenda that only fill missing ids.
 */
export function readCopySource(pathOrPaths = DEFAULT_COPY_DIR) {
  let directory = null;
  let paths;
  if (typeof pathOrPaths === 'string' && statSync(pathOrPaths).isDirectory()) {
    directory = pathOrPaths;
    paths = readdirSync(directory, { withFileTypes: true })
      .filter(entry => entry.isFile() && entry.name.endsWith('.md'))
      .map(entry => entry.name)
      .sort();
  } else {
    paths = Array.isArray(pathOrPaths) ? pathOrPaths : [pathOrPaths];
  }

  const copy = {};
  if (directory) {
    for (const name of paths) {
      const part = parseCopyMarkdown(readFileSync(path.join(directory, name), 'utf8'));
      for (const [id, blocks] of Object.entries(part)) {
        if (Object.prototype.hasOwnProperty.call(copy, id)) {
          throw new Error(`Duplicate copy id "${id}" in ${name}`);
        }
        copy[id] = blocks;
      }
    }
  } else {
    paths.forEach((filePath, index) => {
      if (index > 0 && !existsSync(filePath)) return;
      const part = parseCopyMarkdown(readFileSync(filePath, 'utf8'));
      for (const [id, blocks] of Object.entries(part)) {
        if (!Object.prototype.hasOwnProperty.call(copy, id)) copy[id] = blocks;
      }
    });
  }

  if (!copy['PG-01'] || !copy['MAG-01']) {
    throw new Error('界面文案缺少关键条目（PG-01、MAG-01），请检查文案目录或审阅稿。');
  }
  return copy;
}
