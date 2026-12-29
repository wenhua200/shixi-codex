import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const cloudRoot = path.resolve(here, '..');
const appRoot = path.resolve(cloudRoot, '..');
const updatesDir = path.join(cloudRoot, 'public', 'updates');
const cloudIndexPath = path.join(updatesDir, 'index.html');
const manifestPath = path.join(updatesDir, 'manifest.json');
const rootIndexPath = path.join(appRoot, 'index.html');
const packagePath = path.join(appRoot, 'packaging', 'package.json');
const DEFAULT_RELEASE_URL = 'https://github.com/wenhua200/shixi-codex/releases/latest';
const HOTFIX_URL = 'https://not-don-quixote.kdns.fr/updates/index.html';

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--no-deploy') {
      args.noDeploy = true;
      continue;
    }
    if (!token.startsWith('--')) throw new Error(`未知参数：${token}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`参数缺少值：${token}`);
    args[token.slice(2)] = value;
    index += 1;
  }
  return args;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const packageVersion = readJson(packagePath).version;
  const version = args.version || packageVersion;
  if (!version) throw new Error('无法确定热更版本号');
  const notes = args.notes || `时隙卡册 ${version} 热更新`;
  const minCoreVersion = args['min-core'] || packageVersion || version;

  // Rebuild the single-file frontend into both the workspace root and the static update origin.
  const built = spawnSync(process.execPath, ['src/build.mjs'], {
    cwd: appRoot,
    env: { ...process.env, SHIXI_HOTFIX_VERSION: version },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (built.error) throw built.error;
  if (built.status !== 0) {
    throw new Error(`前端构建失败（退出码 ${built.status}）：\n${built.stderr || ''}`);
  }
  const html = built.stdout;
  if (!html || !html.includes('<!doctype html>') || !html.includes('window.SHIXI_UI_COPY')) {
    throw new Error('前端构建产物不完整，拒绝发布热更新');
  }
  fs.mkdirSync(updatesDir, { recursive: true });
  fs.writeFileSync(rootIndexPath, html, 'utf8');
  fs.writeFileSync(cloudIndexPath, html, 'utf8');

  const sha256 = crypto.createHash('sha256').update(Buffer.from(html, 'utf8')).digest('hex');
  const sizeBytes = Buffer.byteLength(html, 'utf8');
  let existing = {};
  if (fs.existsSync(manifestPath)) {
    existing = readJson(manifestPath);
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      throw new Error('现有 manifest.json 不是有效的 JSON 对象');
    }
  }

  const now = new Date().toISOString();
  const hotfixUrl = `${HOTFIX_URL}?v=${encodeURIComponent(version)}&h=${sha256.slice(0, 12)}`;
  const manifest = {
    schemaVersion: 1,
    hotfix: {
      version,
      coreVersion: packageVersion || version,
      minCoreVersion,
      sha256,
      sizeBytes,
      url: hotfixUrl,
      notes,
      publishedAt: now,
    },
  };
  const installerArgsProvided = ['installer-version', 'installer-notes', 'release-url']
    .some(key => args[key] !== undefined);
  if (existing.installer && !installerArgsProvided) {
    manifest.installer = existing.installer;
  } else {
    const previous = existing.installer && typeof existing.installer === 'object' ? existing.installer : {};
    manifest.installer = {
      version: args['installer-version'] || previous.version || version,
      notes: args['installer-notes'] || previous.notes || `时隙卡册 ${version} 安装包`,
      releaseUrl: args['release-url'] || previous.releaseUrl || DEFAULT_RELEASE_URL,
      publishedAt: now,
    };
  }
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`热更页面：${cloudIndexPath}`);
  console.log(`热更清单：${manifestPath}`);
  console.log(`版本 ${version}，${sizeBytes} 字节，SHA-256 ${sha256}`);

  if (args.noDeploy) {
    console.log('已跳过部署（--no-deploy）');
    return;
  }
  const deployEnv = { ...process.env };
  if (!String(deployEnv.NODE_OPTIONS || '').includes('dns-result-order')) {
    deployEnv.NODE_OPTIONS = [deployEnv.NODE_OPTIONS, '--dns-result-order=ipv4first'].filter(Boolean).join(' ');
  }
  const deployed = spawnSync('npx', ['--yes', 'wrangler', 'deploy'], {
    cwd: cloudRoot,
    env: deployEnv,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: true,
  });
  if (deployed.error) throw deployed.error;
  if (deployed.status !== 0) throw new Error(`wrangler deploy 失败（退出码 ${deployed.status}）`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
