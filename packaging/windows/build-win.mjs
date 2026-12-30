import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { build, Arch } = require('electron-builder');
const here = path.dirname(fileURLToPath(import.meta.url));
const packaging = path.resolve(here, '..');
const workspace = path.resolve(packaging, '..', '..');
const appRoot = path.resolve(packaging, '..');
const externalBuild = process.env.SHIXI_BUILD_ROOT || path.join(os.homedir(), 'shixi-build');
const stage = path.join(here, 'stage');
const runtimeSource = path.join(externalBuild, 'node-v24.22.2-win-x64');
const releaseRoot = path.join(appRoot, 'release', '0.5.0');
const artifactName = 'ShixiCodex-0.5.0-win-x64-setup.exe';

function resetDirectory(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
}

export function prepareWindowsStage() {
  resetDirectory(stage);
  const backend = path.join(stage, 'backend');
  const serverSrc = path.join(packaging, '..', 'server', 'src');
  const destSrc = path.join(backend, 'server', 'src');
  fs.mkdirSync(destSrc, { recursive: true });
  // Explicit allow-list. No database, SDK, adapters, tests, CLI, docs or workspace notes.
  for (const name of fs.readdirSync(serverSrc).sort()) {
    if (!name.endsWith('.mjs') || name === 'cli.mjs') continue;
    fs.copyFileSync(path.join(serverSrc, name), path.join(destSrc, name));
  }
  for (const name of ['official-skills.snapshot.json', 'official-items.snapshot.json']) {
    copyFile(path.join(packaging, '..', 'server', 'data', name), path.join(backend, 'server', 'data', name));
  }
  // Shared pure rule modules imported by the Node backend via ../../src/.
  for (const name of ['formula-tools.js', 'dice-formula-tools.js', 'skill-tools.js', 'magic-tools.js', 'linkage-tools.js', 'reference-data.js', 'skill-schema.json', 'item-tools.js']) {
    copyFile(path.join(appRoot, 'src', name), path.join(backend, 'src', name));
  }
  const built = spawnSync(process.execPath, [path.join(appRoot, 'src', 'build.mjs')], {
    cwd: path.join(appRoot, 'src'), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024,
  });
  if (built.status !== 0) throw new Error('Frontend build failed: ' + built.stderr);
  fs.writeFileSync(path.join(appRoot, 'index.html'), built.stdout, 'utf8');
  fs.writeFileSync(path.join(backend, 'index.html'), built.stdout, 'utf8');
  if (!fs.existsSync(path.join(runtimeSource, 'node.exe'))) throw new Error('Node 24.22.2 runtime not found: ' + runtimeSource);
  copyFile(path.join(runtimeSource, 'node.exe'), path.join(stage, 'runtime', 'node.exe'));
  copyFile(path.join(runtimeSource, 'LICENSE'), path.join(stage, 'runtime', 'LICENSE.node.txt'));
  return stage;
}

async function main() {
  prepareWindowsStage();
  const icon = path.join(here, 'assets', 'icon.ico');
  const config = {
    appId: 'com.shixi.codex.desktop',
    productName: '时隙卡册',
    copyright: '时隙卡册',
    directories: { app: path.join(here, 'app'), output: path.join(here, 'dist'), buildResources: path.join(here, 'assets') },
    // The desktop main/preload use Electron and Node built-ins only. Android/build-only
    // packages from the shared packaging workspace must not leak into app.asar.
    files: ['main.cjs', 'preload.cjs', 'package.json', '!node_modules/**'],
    extraResources: [
      { from: 'windows/stage/backend', to: 'backend' },
      { from: 'windows/stage/runtime', to: 'runtime' },
    ],
    asar: true,
    compression: 'normal',
    npmRebuild: false,
    buildDependenciesFromSource: false,
    nodeGypRebuild: false,
    electronDist: path.join(packaging, 'node_modules', 'electron', 'dist'),
    electronVersion: '45.8.2',
    artifactName,
    publish: null,
    win: {
      target: [{ target: 'nsis', arch: ['x64'] }],
      icon,
      executableName: 'ShixiCodex',
      requestedExecutionLevel: 'asInvoker',
    },
    nsis: {
      // Assisted installer: the user can pick the installation directory instead of
      // being locked to electron-builder's default per-user one-click location.
      oneClick: false,
      perMachine: false,
      allowElevation: true,
      allowToChangeInstallationDirectory: true,
      createDesktopShortcut: true,
      createStartMenuShortcut: true,
      shortcutName: '时隙卡册',
      uninstallDisplayName: '时隙卡册 0.5.0',
      deleteAppDataOnUninstall: false,
      runAfterFinish: true,
      differentialPackage: false,
    },
  };
  process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';
  if (!process.env.ELECTRON_BUILDER_BINARIES_MIRROR) {
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR = 'https://npmmirror.com/mirrors/electron-builder-binaries/';
  }
  await build({ projectDir: packaging, config, targets: require('electron-builder').Platform.WINDOWS.createTarget('nsis', Arch.x64) });
  const builtFile = path.join(here, 'dist', artifactName);
  if (!fs.existsSync(builtFile)) throw new Error('NSIS output not found: ' + builtFile);
  fs.mkdirSync(releaseRoot, { recursive: true });
  const finalFile = path.join(releaseRoot, artifactName);
  fs.copyFileSync(builtFile, finalFile);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(finalFile)).digest('hex');
  console.log(`Windows installer: ${finalFile}\nSHA-256 ${digest}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
