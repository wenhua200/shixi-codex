#!/usr/bin/env node
// 《时隙卡册》云端数据库自动本地备份脚本（直连 https://not-don-quixote.kdns.fr，免依赖 Wrangler/R2）
// 用法：
//   node cloud/scripts/backup-d1.mjs           # 立即强制备份一次
//   node cloud/scripts/backup-d1.mjs --daily   # 定时模式：若今天已成功备份则跳过
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cloudDir = path.resolve(here, '..');
const backupDir = path.join(cloudDir, 'backups');
const logFile = path.join(backupDir, 'backup.log');
const CLOUD_BASE = (process.env.SHIXI_CLOUD_BASE || 'https://not-don-quixote.kdns.fr').replace(/\/+$/, '');
const CRED_FILE = process.env.SHIXI_BACKUP_CREDENTIALS || path.join(os.homedir(), '.shixi-signing', 'cloud-backup.json');
const KEEP_COUNT = 30;
const dailyOnly = process.argv.includes('--daily');

function pad(n) { return String(n).padStart(2, '0'); }
function nowParts() {
  const d = new Date();
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const time = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const iso = `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return { date, time, iso };
}

function appendLog(line) {
  fs.mkdirSync(backupDir, { recursive: true });
  fs.appendFileSync(logFile, `[${nowParts().iso}] ${line}\n`, 'utf8');
}

function listBackups() {
  if (!fs.existsSync(backupDir)) return [];
  return fs.readdirSync(backupDir)
    .filter(name => /^shixi-cloud-\d{4}-\d{2}-\d{2}_\d{6}\.json$/.test(name))
    .sort();
}

function readAdminPassword() {
  if (process.env.SHIXI_ADMIN_PASSWORD) return process.env.SHIXI_ADMIN_PASSWORD.trim();
  if (!fs.existsSync(CRED_FILE)) {
    throw new Error(`找不到本地备份口令文件：${CRED_FILE}（可设置环境变量 SHIXI_ADMIN_PASSWORD 或创建该文件）`);
  }
  const raw = JSON.parse(fs.readFileSync(CRED_FILE, 'utf8').replace(/^\uFEFF/, ''));
  const pwd = typeof raw.adminPassword === 'string' ? raw.adminPassword.trim() : '';
  if (!pwd) throw new Error(`${CRED_FILE} 缺少 adminPassword 字段`);
  return pwd;
}

function writeAtomic(filePath, content) {
  const tmp = filePath + '.tmp';
  fs.writeFileSync(tmp, content, 'utf8');
  fs.renameSync(tmp, filePath);
}

async function fetchText(url, options = {}) {
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
      const text = await res.text();
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 200)}`);
      return { res, text };
    } catch (err) {
      lastErr = err;
      if (attempt < 3) await new Promise(r => setTimeout(r, 1500 * attempt));
    }
  }
  throw lastErr;
}

async function main() {
  fs.mkdirSync(backupDir, { recursive: true });
  const { date, time } = nowParts();

  if (dailyOnly) {
    const todayPrefix = `shixi-cloud-${date}_`;
    const existing = listBackups().filter(name => name.startsWith(todayPrefix));
    if (existing.length > 0) {
      console.log(`今日已存在备份（${existing[existing.length - 1]}），跳过重复备份。`);
      return;
    }
  }

  const adminPassword = readAdminPassword();
  console.log(`正在连接 ${CLOUD_BASE} 导出完整云端数据库备份...`);

  const login = await fetchText(`${CLOUD_BASE}/api/cloud/v1/admin/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: adminPassword }),
  });
  const loginJson = JSON.parse(login.text);
  const cookie = (login.res.headers.get('set-cookie') || '').split(';')[0];
  const authHeaders = {
    ...(cookie ? { Cookie: cookie } : {}),
    ...(loginJson.token ? { 'X-Admin-Token': loginJson.token } : {}),
  };

  const backup = await fetchText(`${CLOUD_BASE}/api/cloud/v1/admin/backup`, { headers: authHeaders });
  const parsed = JSON.parse(backup.text);
  if (!parsed || !parsed.ok || !parsed.tables || !Array.isArray(parsed.tables.official_skills)) {
    throw new Error('云端返回的备份结构不完整，已中止保存。');
  }

  const finalName = `shixi-cloud-${date}_${time}.json`;
  const finalPath = path.join(backupDir, finalName);
  const pretty = JSON.stringify(parsed, null, 2) + '\n';
  writeAtomic(finalPath, pretty);

  let skillsBytes = 0;
  let itemsBytes = 0;
  try {
    const s = await fetchText(`${CLOUD_BASE}/api/cloud/v1/catalog/skills`);
    JSON.parse(s.text);
    writeAtomic(path.join(backupDir, 'latest-official-skills.json'), s.text);
    skillsBytes = Buffer.byteLength(s.text, 'utf8');
    const i = await fetchText(`${CLOUD_BASE}/api/cloud/v1/catalog/items`);
    JSON.parse(i.text);
    writeAtomic(path.join(backupDir, 'latest-official-items.json'), i.text);
    itemsBytes = Buffer.byteLength(i.text, 'utf8');
  } catch (err) {
    appendLog(`WARN catalog snapshot skipped: ${err.message}`);
  }

  const all = listBackups();
  let removed = 0;
  if (all.length > KEEP_COUNT) {
    for (const oldName of all.slice(0, all.length - KEEP_COUNT)) {
      try { fs.rmSync(path.join(backupDir, oldName), { force: true }); removed += 1; } catch { /* ignore */ }
    }
  }

  const c = parsed.counts || {};
  const sizeKb = (Buffer.byteLength(pretty, 'utf8') / 1024).toFixed(1);
  const summary = `OK ${finalName} (${sizeKb} KiB) | skills=${c.official_skills ?? 0}, items=${c.official_items ?? 0}, workshop=${c.workshop_items ?? 0}, shares=${c.shared_cards ?? 0}, parties=${c.parties ?? 0}, users=${c.users ?? 0} | kept=${Math.min(all.length, KEEP_COUNT)}${removed ? ` | pruned=${removed}` : ''}`;
  appendLog(summary);
  console.log('备份成功：' + finalPath);
  console.log(summary);
}

main().catch(err => {
  const msg = err && err.message ? err.message : String(err);
  appendLog(`ERROR ${msg}`);
  console.error('备份失败：' + msg);
  process.exit(1);
});
