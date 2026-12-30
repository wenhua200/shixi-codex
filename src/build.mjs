// Bundle the source modules into one portable offline HTML file.
// Usage (PowerShell): node build.mjs | Out-File -Encoding utf8 ..\index.html
// The HTML is written to stdout so a host wrapper or redirect can choose the destination.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { readCopySource } from './copy-source.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = name => readFileSync(path.join(here, name), 'utf8');
const escapeScript = code => code.replace(/<\/script/gi, '<\\/script');
const template = read('template.html');
const styles = read('styles.css');
const data = escapeScript(read('reference-data.js'));
const skillSchema = 'window.SHIXI_SKILL_SCHEMA = ' + JSON.stringify(JSON.parse(read('skill-schema.json').replace(/^\uFEFF/, ''))) + ';';
const skillTools = escapeScript(read('skill-tools.js'));
const magicTools = escapeScript(read('magic-tools.js'));
const formulaTools = escapeScript(read('formula-tools.js'));
const diceTools = escapeScript(read('dice-formula-tools.js'));
const linkageTools = escapeScript(read('linkage-tools.js'));
const itemTools = escapeScript(read('item-tools.js'));
const xlsxImport = escapeScript(read('xlsx-import.js'));
const cloudClient = escapeScript(read('cloud-client.js'));
const app = escapeScript(read('app.js'));
const copy = JSON.stringify(readCopySource());

function resolveAppVersion() {
  let version = '0.5.0';
  try {
    const pkg = JSON.parse(readFileSync(path.join(here, '..', 'packaging', 'package.json'), 'utf8').replace(/^\uFEFF/, ''));
    if (pkg && typeof pkg.version === 'string' && pkg.version.trim()) version = pkg.version.trim();
  } catch (error) { /* packaging metadata is optional while developing the frontend */ }
  const hotfixVersion = String(process.env.SHIXI_HOTFIX_VERSION || '').trim();
  if (hotfixVersion) version = hotfixVersion;
  return version;
}

const appVersion = resolveAppVersion();

let html = template.replace('/*__STYLES__*/', () => styles);
html = html.replace('/*__DATA__*/', () => data);
html = html.replace('/*__SKILL_SCHEMA__*/', () => skillSchema);
html = html.replace('/*__SKILL_TOOLS__*/', () => skillTools);
html = html.replace('/*__MAGIC_TOOLS__*/', () => magicTools);
html = html.replace('/*__FORMULA_TOOLS__*/', () => formulaTools);
html = html.replace('/*__DICE_TOOLS__*/', () => diceTools);
html = html.replace('/*__LINKAGE_TOOLS__*/', () => linkageTools);
html = html.replace('/*__ITEM_TOOLS__*/', () => itemTools);
html = html.replace('/*__COPY__*/', () => 'window.SHIXI_APP_VERSION = ' + JSON.stringify(appVersion) + ';\nwindow.SHIXI_UI_COPY = ' + copy + ';');
html = html.replace('/*__CLOUD_CLIENT__*/', () => cloudClient);
html = html.replace('/*__XLSX_IMPORT__*/', () => xlsxImport);
html = html.replace('/*__APP__*/', () => app);

process.stdout.write(html);
process.stderr.write(`Bundle: ${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KiB (single-file frontend, CSS/JS/data inlined, version ${appVersion})\nTarget: ${path.resolve(here, '..', 'index.html')}\n`);
