// Read-only virtual files for the bundled official catalog and rules.
import referenceText from './generated-reference.mjs';
import skillsSnapshot from '../../../server/data/official-skills.snapshot.json';
import itemsSnapshot from '../../../server/data/official-items.snapshot.json';
import skillSchema from '../../../src/skill-schema.json';

const snapshots = {
  'official-skills.snapshot.json': skillsSnapshot,
  'official-items.snapshot.json': itemsSnapshot,
};

function locate(file) {
  const name = file && typeof file === 'object' && file.href ? file.href : String(file || '');
  return name.replace(/\\/g, '/').split('?')[0];
}

export function existsSync(file) {
  const name = locate(file);
  return name.endsWith('/shixi.db') || /(?:official-skills|official-items)\.snapshot\.json$/.test(name)
    || name.endsWith('/src/reference-data.js') || name.endsWith('/src/skill-schema.json') || name.endsWith('/index.html');
}

export function readFileSync(file, _encoding) {
  const name = locate(file);
  for (const [suffix, snapshot] of Object.entries(snapshots)) if (name.endsWith('/' + suffix)) return JSON.stringify(snapshot);
  if (name.endsWith('/src/skill-schema.json')) return JSON.stringify(skillSchema);
  if (name.endsWith('/src/reference-data.js')) return referenceText;
  if (name.endsWith('/index.html')) return '<!doctype html>';
  const error = new Error('ENOENT: virtual file not found: ' + name);
  error.code = 'ENOENT';
  throw error;
}

export function mkdirSync(_directory, _options) { /* app-private storage is created natively */ }
export function writeFileSync(_file, _data, _options) { /* handled natively on Android */ }
export function renameSync(_oldPath, _newPath) { /* handled natively on Android */ }
export function unlinkSync(_file) { /* handled natively on Android */ }

export default { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync };
