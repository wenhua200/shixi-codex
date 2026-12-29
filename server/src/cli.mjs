#!/usr/bin/env node
// 维护用命令行：同步官方技能/物品快照、查看后端统计。不参与网页或骰娘插件的在线请求。
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const dbPath = process.env.SHIXI_DB_PATH === ':memory:' ? ':memory:' : (process.env.SHIXI_DB_PATH ? path.resolve(process.env.SHIXI_DB_PATH) : path.join(serverRoot, 'data', 'shixi.db'));
const defaultSnapshot = path.join(serverRoot, 'data', 'official-skills.snapshot.json');
const defaultItemsSnapshot = path.join(serverRoot, 'data', 'official-items.snapshot.json');

const [command, argument] = process.argv.slice(2);
if (!command || command === 'help' || command === '--help') {
  console.log('用法：node src/cli.mjs sync-skills [快照文件] | sync-items [快照文件] | info');
  process.exit(0);
}

if (command === 'sync-skills') {
  const file = argument ? path.resolve(argument) : defaultSnapshot;
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const store = openStore({ dbPath });
  try {
    const result = store.replaceOfficialCatalog(raw.snapshot || raw, { force: process.env.SHIXI_FORCE_SYNC === '1' });
    console.log(JSON.stringify({ ok: true, file, ...result }, null, 2));
  } finally { store.close(); }
} else if (command === 'sync-items') {
  const file = argument ? path.resolve(argument) : defaultItemsSnapshot;
  const raw = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  const store = openStore({ dbPath });
  try {
    const result = store.replaceOfficialItemsCatalog(raw.snapshot || raw, { force: process.env.SHIXI_FORCE_SYNC === '1' });
    console.log(JSON.stringify({ ok: true, file, ...result }, null, 2));
  } finally { store.close(); }
} else if (command === 'info') {
  const store = openStore({ dbPath });
  try { console.log(JSON.stringify({ dbPath, ...store.stats() }, null, 2)); }
  finally { store.close(); }
} else {
  console.error('未知命令：' + command);
  process.exit(2);
}
