#!/usr/bin/env node
// 时隙卡册后端入口：只负责角色数据、官方技能库/物品库与供骰娘插件调用的 HTTP API。
// 不包含骰点规则，不连接 QQ / OneBot，不负责 QQ 号与角色的绑定。
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.mjs';
import { createApp } from './app.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverRoot = path.resolve(here, '..');
const appRoot = path.resolve(serverRoot, '..');

function intEnv(name, fallback) {
  const value = process.env[name];
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0 || number > 65535) throw new Error(`${name} 必须是 0–65535 的整数`);
  return number;
}

export function resolveConfig(env = process.env) {
  const dataDir = env.SHIXI_DATA_DIR ? path.resolve(env.SHIXI_DATA_DIR) : path.join(serverRoot, 'data');
  const portExplicit = (env.SHIXI_PORT !== undefined && env.SHIXI_PORT !== '') || (env.PORT !== undefined && env.PORT !== '');
  return {
    host: env.SHIXI_HOST || '127.0.0.1',
    port: intEnv('SHIXI_PORT', intEnv('PORT', 8787)),
    portExplicit,
    dbPath: env.SHIXI_DB_PATH === ':memory:' ? ':memory:' : (env.SHIXI_DB_PATH ? path.resolve(env.SHIXI_DB_PATH) : path.join(dataDir, 'shixi.db')),
    snapshotPath: env.SHIXI_SKILLS_SNAPSHOT ? path.resolve(env.SHIXI_SKILLS_SNAPSHOT) : path.join(serverRoot, 'data', 'official-skills.snapshot.json'),
    itemsSnapshotPath: env.SHIXI_ITEMS_SNAPSHOT ? path.resolve(env.SHIXI_ITEMS_SNAPSHOT) : path.join(serverRoot, 'data', 'official-items.snapshot.json'),
    indexPath: env.SHIXI_INDEX_HTML ? path.resolve(env.SHIXI_INDEX_HTML) : path.join(appRoot, 'index.html'),
    hotfixIndexPath: env.SHIXI_HOTFIX_INDEX_HTML ? path.resolve(env.SHIXI_HOTFIX_INDEX_HTML) : '',
    hotfixStatePath: env.SHIXI_HOTFIX_STATE_PATH ? path.resolve(env.SHIXI_HOTFIX_STATE_PATH) : '',
    coreVersion: env.SHIXI_CORE_VERSION || '',
    adminToken: env.SHIXI_ADMIN_TOKEN || '',
  };
}

export async function startServer({ env = process.env, quiet = false } = {}) {
  const config = resolveConfig(env);
  const store = openStore({ dbPath: config.dbPath, snapshotPath: config.snapshotPath, forceSeed: env.SHIXI_RESEED === '1' });
  const seed = store.seedOfficialFromFile(config.snapshotPath);
  const itemSeed = store.seedOfficialItemsFromFile(config.itemsSnapshotPath);
  const server = createApp({
    store,
    indexPath: config.indexPath,
    hotfixIndexPath: config.hotfixIndexPath,
    hotfixStatePath: config.hotfixStatePath,
    coreVersion: config.coreVersion,
    adminToken: config.adminToken,
    disableAdminSync: env.SHIXI_DISABLE_ADMIN_SYNC === '1',
  });

  const listenOnce = port => new Promise((resolve, reject) => {
    const onError = error => { server.off('listening', onListening); reject(error); };
    const onListening = () => { server.off('error', onError); resolve(); };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, config.host);
  });

  let fallbackFrom = null;
  const maxAttempts = config.portExplicit ? 1 : 20;
  for (let offset = 0; offset < maxAttempts; offset += 1) {
    const candidatePort = config.port + offset;
    try {
      await listenOnce(candidatePort);
      if (offset > 0) fallbackFrom = config.port;
      break;
    } catch (error) {
      const retryable = !config.portExplicit && error && (error.code === 'EADDRINUSE' || error.code === 'EACCES') && offset + 1 < maxAttempts;
      if (!retryable) throw error;
    }
  }
  const address = server.address();
  const baseUrl = `http://${config.host === '0.0.0.0' ? '127.0.0.1' : config.host}:${address.port}`;
  const stats = store.stats();
  if (!quiet) {
    console.log('');
    console.log('  时隙卡册后端已启动');
    if (fallbackFrom !== null) console.log(`  提示：默认端口 ${fallbackFrom} 被其他程序占用或保留，已自动改用端口 ${address.port}`);
    console.log(`  角色卡网页   ${baseUrl}/`);
    console.log(`  接口健康检查 ${baseUrl}/api/v1/health`);
    const apiDocs = path.join(serverRoot, 'API.md');
    if (existsSync(apiDocs)) console.log(`  API 文档     ${apiDocs}`);
    console.log(`  数据库       ${config.dbPath}`);
    console.log(`  官方技能      ${stats.officialSkills} 条${seed.changed ? '（已从快照同步）' : '（与快照一致）'}`);
    console.log(`  官方物品      ${stats.officialItems} 条${itemSeed.changed ? '（已从快照同步）' : '（与快照一致）'}`);
    console.log(`  已保存角色   ${stats.characters} 张`);
    console.log('  仅提供角色卡后端，不含骰点逻辑、不连接 QQ。按 Ctrl+C 停止。');
    console.log('');
  }
  return { server, store, config, baseUrl };
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  startServer().then(({ server }) => {
    let closing = false;
    const stop = reason => {
      if (closing) return;
      closing = true;
      console.log(`\n收到 ${reason}，正在保存并关闭后端…`);
      server.close(() => process.exit(0));
      setTimeout(() => process.exit(1), 5000).unref();
    };
    process.on('SIGINT', () => stop('SIGINT'));
    process.on('SIGTERM', () => stop('SIGTERM'));
    // The packaged desktop shell asks for a graceful save/close over its private IPC channel.
    process.on('message', message => { if (message && message.type === 'shutdown') stop('desktop_shutdown'); });
    process.on('disconnect', () => stop('desktop_disconnected'));
  }).catch(error => {
    console.error('时隙卡册后端启动失败：', error && error.message ? error.message : error);
    if (error && (error.code === 'EADDRINUSE' || error.code === 'EACCES')) console.error('端口已被占用或被系统/代理程序保留，可用环境变量 SHIXI_PORT 换一个端口。');
    process.exit(1);
  });
}
