'use strict';
// Windows desktop shell for Shixi Codex.
// Electron only owns the window and OS dialogs. The proven Node backend runs as a bundled
// Node 24 sidecar on 127.0.0.1:8787 and owns all character data in SQLite.
const { app, BrowserWindow, dialog, ipcMain, session, clipboard, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

const HOST = '127.0.0.1';
const PORT = 8787;
const BASE_URL = `http://${HOST}:${PORT}`;
const MAX_BACKUP_BYTES = 15 * 1024 * 1024;
const userDataDir = process.env.SHIXI_DESKTOP_DATA_DIR || path.join(app.getPath('appData'), 'ShixiCodex');
app.setPath('userData', userDataDir);

let mainWindow = null;
let backendChild = null;
let backendLogFd = null;
let backendOutput = '';
let backendExpectedExit = false;
let appQuitting = false;
let allowQuit = false;
let shutdownTask = null;
let logFile = path.join(userDataDir, 'logs', 'backend.log');

function resourceRoots() {
  if (app.isPackaged) {
    return {
      backend: path.join(process.resourcesPath, 'backend'),
      runtime: path.join(process.resourcesPath, 'runtime'),
    };
  }
  return {
    backend: process.env.SHIXI_DEV_BACKEND_ROOT || path.join(__dirname, '..', 'stage', 'backend'),
    runtime: process.env.SHIXI_DEV_NODE_DIR || path.join(__dirname, '..', 'stage', 'runtime'),
  };
}

function openBackendLog() {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  try {
    if (fs.statSync(logFile).size > 2 * 1024 * 1024) fs.renameSync(logFile, logFile + '.old');
  } catch (_error) { /* no existing log */ }
  backendLogFd = fs.openSync(logFile, 'a');
  backendOutput = '';
}

function logBackend(chunk) {
  const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
  backendOutput = (backendOutput + text).slice(-16000);
  if (backendLogFd !== null) {
    try { fs.writeSync(backendLogFd, text); } catch (_error) { /* logging must not break the card */ }
  }
}

function closeBackendLog() {
  if (backendLogFd === null) return;
  try { fs.closeSync(backendLogFd); } catch (_error) { /* already closed */ }
  backendLogFd = null;
}

function backendConfig() {
  const roots = resourceRoots();
  const dataDir = path.join(userDataDir, 'data');
  return {
    ...roots,
    nodeExe: path.join(roots.runtime, 'node.exe'),
    serverEntry: path.join(roots.backend, 'server', 'src', 'server.mjs'),
    indexPath: path.join(roots.backend, 'index.html'),
    skillsSnapshot: path.join(roots.backend, 'server', 'data', 'official-skills.snapshot.json'),
    itemsSnapshot: path.join(roots.backend, 'server', 'data', 'official-items.snapshot.json'),
    dataDir,
    dbPath: path.join(dataDir, 'shixi.db'),
  };
}

function checkPortFree() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', error => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error('127.0.0.1:8787 已被占用。\n\n请先关闭此前打开的时隙卡册后端、另一个本程序窗口，或占用该端口的程序后重试。骰娘 API 固定使用这个地址，本程序不会静默改端口。'));
      } else reject(new Error('无法检查本机端口 8787：' + error.message));
    });
    probe.listen(PORT, HOST, () => probe.close(() => resolve()));
  });
}

function waitForHealth(timeoutMs = 20000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let timer = null;
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error); else resolve();
    };
    const poll = () => {
      if (settled) return;
      const req = http.get({ host: HOST, port: PORT, path: '/api/v1/health', timeout: 800 }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => { body += chunk; });
        res.on('end', () => {
          try {
            const data = JSON.parse(body);
            if (res.statusCode === 503) { finish(new Error('本机角色数据库无法读取，且没有可用备份。为了避免覆盖原数据，程序没有新建空白卡。\n\n' + (data.error && data.error.message ? data.error.message : '请查看日志。'))); return; }
            if (res.statusCode === 200 && data.status === 'ok' && data.service === 'shixi-codex-backend') { finish(); return; }
          } catch (_error) { /* retry until timeout */ }
          schedule();
        });
      });
      req.on('timeout', () => req.destroy());
      req.on('error', schedule);
    };
    const schedule = () => {
      if (settled) return;
      if (Date.now() - started >= timeoutMs) { finish(new Error('本机角色卡服务启动超时。请查看日志或重新启动程序。')); return; }
      timer = setTimeout(poll, 160);
    };
    poll();
  });
}

function describeBackendExit(code, signal) {
  const tail = backendOutput.trim().split(/\r?\n/).slice(-12).join('\n');
  return `本机角色卡服务未能启动（退出码 ${code === null ? '无' : code}${signal ? '，' + signal : ''}）。\n\n${tail || '没有可用的错误输出。'}\n\n完整日志：${logFile}`;
}

async function startBackend() {
  await checkPortFree();
  const config = backendConfig();
  for (const [label, file] of [
    ['内置 Node 运行时', config.nodeExe], ['后端入口', config.serverEntry], ['前端页面', config.indexPath],
    ['官方技能快照', config.skillsSnapshot], ['官方物品快照', config.itemsSnapshot],
  ]) {
    if (!fs.existsSync(file)) throw new Error(`安装文件不完整：缺少${label}（${file}）。请重新安装。`);
  }
  openBackendLog();
  const env = {
    ...process.env,
    SHIXI_HOST: HOST,
    SHIXI_PORT: String(PORT),
    SHIXI_DATA_DIR: config.dataDir,
    SHIXI_DB_PATH: config.dbPath,
    SHIXI_SKILLS_SNAPSHOT: config.skillsSnapshot,
    SHIXI_ITEMS_SNAPSHOT: config.itemsSnapshot,
    SHIXI_INDEX_HTML: config.indexPath,
    SHIXI_ADMIN_TOKEN: '',
    SHIXI_DISABLE_ADMIN_SYNC: '1',
  };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  delete env.SHIXI_RESEED;
  backendExpectedExit = false;
  const child = spawn(config.nodeExe, [config.serverEntry], {
    cwd: config.backend,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  backendChild = child;
  logBackend(`[desktop] starting bundled Node backend on ${BASE_URL}; data=${config.dataDir}\n`);
  child.stdout.on('data', logBackend);
  child.stderr.on('data', logBackend);
  let exited = false;
  let resolveExit = null;
  const exitPromise = new Promise(resolve => { resolveExit = resolve; });
  child.once('error', error => {
    logBackend(`[desktop] backend spawn error: ${error.message}\n`);
    if (!exited) { exited = true; if (resolveExit) resolveExit(); }
  });
  child.once('exit', (code, signal) => {
    if (!exited) { exited = true; if (resolveExit) resolveExit(); }
    logBackend(`[desktop] backend exited code=${code} signal=${signal}\n`);
    if (backendChild === child) backendChild = null;
    if (backendExpectedExit || appQuitting) return;
    backendExpectedExit = true;
    const detail = describeBackendExit(code, signal);
    if (!app.isReady()) return;
    dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
      type: 'error', title: '时隙卡册', message: '本机角色卡服务意外停止',
      detail: detail + '\n\n尚未完成保存的修改可能没有写入；重新打开后，上次已成功保存的数据仍会保留。',
      buttons: ['退出程序'], defaultId: 0, noLink: true,
    }).finally(() => { appQuitting = true; if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close(); else app.quit(); });
  });
  try {
    await Promise.race([
      waitForHealth(20000),
      exitPromise.then(() => { throw new Error(describeBackendExit(child.exitCode, child.signalCode)); }),
    ]);
  } catch (error) {
    backendExpectedExit = true;
    if (backendChild === child && child.exitCode === null) { try { child.kill(); } catch (_error) { /* ignore */ } }
    closeBackendLog();
    throw error;
  }
}

function stopBackend(timeoutMs = 6000) {
  return new Promise(resolve => {
    const child = backendChild;
    backendExpectedExit = true;
    if (!child || child.exitCode !== null || !child.connected) {
      backendChild = null;
      closeBackendLog();
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(killTimer);
      closeBackendLog();
      resolve();
    };
    child.once('exit', finish);
    const killTimer = setTimeout(() => {
      try { child.kill(); } catch (_error) { /* ignore */ }
      setTimeout(finish, 800);
    }, timeoutMs);
    try {
      child.send({ type: 'shutdown' }, error => {
        if (error) { try { child.kill(); } catch (_error) { /* ignore */ } }
      });
    } catch (_error) { try { child.kill(); } catch (_ignored) { /* ignore */ } }
  });
}

function isTrustedSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  try { return new URL(event.senderFrame.url).origin === BASE_URL; } catch (_error) { return false; }
}

function requireTrusted(event) {
  if (!isTrustedSender(event)) throw new Error('拒绝来自非应用页面的桌面调用');
}

function safeBackupName(value) {
  const cleaned = String(value || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120);
  return cleaned || '时隙卡册_角色备份.json';
}

function registerIpc() {
  ipcMain.handle('shixi:export-json', async (event, payload) => {
    requireTrusted(event);
    const fileName = safeBackupName(payload && payload.fileName);
    const text = typeof (payload && payload.text) === 'string' ? payload.text : '';
    if (Buffer.byteLength(text, 'utf8') > MAX_BACKUP_BYTES) return { ok: false, error: '备份超过 15 MB，无法导出' };
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: '导出角色备份', defaultPath: path.join(app.getPath('documents'), fileName),
      filters: [{ name: '时隙卡册角色备份 (JSON)', extensions: ['json'] }],
    });
    if (picked.canceled || !picked.filePath) return { cancelled: true };
    try {
      await fsp.writeFile(picked.filePath, text, { encoding: 'utf8' });
      return { ok: true };
    } catch (error) { return { ok: false, error: error && error.message ? error.message : '写入备份失败' }; }
  });
  ipcMain.handle('shixi:import-json', async event => {
    requireTrusted(event);
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入角色备份', properties: ['openFile'],
      filters: [{ name: '时隙卡册角色备份 (JSON)', extensions: ['json'] }],
    });
    if (picked.canceled || !picked.filePaths.length) return { cancelled: true };
    try {
      const filePath = picked.filePaths[0];
      const stat = await fsp.stat(filePath);
      if (!stat.isFile()) return { ok: false, error: '所选项目不是文件' };
      if (stat.size > MAX_BACKUP_BYTES) return { ok: false, error: '文件超过 15 MB，可能不是本程序导出的角色备份' };
      let text = await fsp.readFile(filePath, 'utf8');
      if (text.startsWith('\uFEFF')) text = text.slice(1);
      return { ok: true, text, name: path.basename(filePath) };
    } catch (error) { return { ok: false, error: error && error.message ? error.message : '无法读取备份文件' }; }
  });
  ipcMain.handle('shixi:print', async event => {
    requireTrusted(event);
    if (!mainWindow || mainWindow.isDestroyed()) return { ok: false, error: '窗口已关闭' };
    return new Promise(resolve => {
      mainWindow.webContents.print({ silent: false, printBackground: true }, (success, failureReason) => {
        resolve({ ok: success || failureReason === 'cancelled', error: success ? undefined : failureReason });
      });
    });
  });
  ipcMain.handle('shixi:copy', async (event, payload) => {
    requireTrusted(event);
    const text = payload && typeof payload.text === 'string' ? payload.text : '';
    clipboard.writeText(text);
    return { ok: true };
  });
}

function createWindow() {
  const preload = path.join(__dirname, 'preload.cjs');
  mainWindow = new BrowserWindow({
    width: 1380, height: 900, minWidth: 960, minHeight: 620,
    show: false, backgroundColor: '#17233b', title: '时隙卡册',
    autoHideMenuBar: true, resizable: true,
    webPreferences: {
      preload, contextIsolation: true, nodeIntegration: false, sandbox: true,
      webSecurity: true, allowRunningInsecureContent: false, spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  mainWindow.removeMenu();
  mainWindow.once('ready-to-show', () => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show(); });
  mainWindow.on('close', event => {
    if (allowQuit) return;
    event.preventDefault();
    beginShutdown({ destroyWindow: true });
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(details => {
    if (details && typeof details.url === 'string') {
      try {
        const target = new URL(details.url);
        if (target.protocol === 'https:' && target.hostname === 'not-don-quixote.kdns.fr') {
          shell.openExternal(details.url);
        }
      } catch (_error) { /* ignore invalid URLs */ }
    }
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    try { if (new URL(url).origin !== BASE_URL) event.preventDefault(); } catch (_error) { event.preventDefault(); }
  });
  mainWindow.webContents.on('will-attach-webview', event => event.preventDefault());
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (appQuitting) return;
    appQuitting = true;
    dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
      type: 'error', title: '时隙卡册', message: '角色卡页面意外停止',
      detail: `页面进程已退出（${details.reason || '未知原因'}）。请重新打开程序；已提示“已保存”的内容已写入本机数据库。`,
      buttons: ['重新打开'], defaultId: 0, noLink: true,
    }).finally(() => { if (mainWindow && !mainWindow.isDestroyed()) mainWindow.reload(); else app.quit(); });
  });
  mainWindow.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || appQuitting) return;
    dialog.showErrorBox('时隙卡册页面加载失败', `无法打开 ${validatedURL}\n${errorDescription}（${errorCode}）\n\n请查看日志：${logFile}`);
  });
  mainWindow.loadURL(BASE_URL + '/').catch(error => {
    if (!appQuitting) dialog.showErrorBox('时隙卡册无法打开页面', (error && error.message ? error.message : String(error)) + '\n\n日志：' + logFile);
  });
}

async function flushRenderer(timeoutMs = 3500) {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return;
  try {
    await Promise.race([
      mainWindow.webContents.executeJavaScript(
        '(async()=>{try{await window.ShixiRuntimeFlush?.();return true;}catch(e){return false;}})()', true
      ),
      new Promise(resolve => setTimeout(resolve, timeoutMs)),
    ]);
  } catch (_error) { /* renderer gone; saved revisions remain durable */ }
}

function beginShutdown({ destroyWindow = false } = {}) {
  if (allowQuit) return Promise.resolve();
  if (shutdownTask) return shutdownTask;
  appQuitting = true;
  backendExpectedExit = true;
  shutdownTask = (async () => {
    await flushRenderer();
    await stopBackend();
    allowQuit = true;
    if (destroyWindow && mainWindow && !mainWindow.isDestroyed()) mainWindow.destroy();
    app.quit();
  })();
  return shutdownTask;
}

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
  app.on('before-quit', event => {
    if (allowQuit) return;
    event.preventDefault();
    beginShutdown();
  });
  app.on('window-all-closed', () => { if (allowQuit) app.quit(); });
  app.whenReady().then(async () => {
    try {
      session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
      session.defaultSession.setPermissionCheckHandler(() => false);
      registerIpc();
      await startBackend();
      createWindow();
    } catch (error) {
      appQuitting = true;
      backendExpectedExit = true;
      if (backendChild) { try { backendChild.kill(); } catch (_error) { /* ignore */ } }
      const message = error && error.message ? error.message : String(error);
      const tail = `${message}\n\n数据目录：${path.join(userDataDir, 'data')}\n日志：${logFile}`;
      app.whenReady().then(() => {
        dialog.showErrorBox('时隙卡册无法启动', tail);
        allowQuit = true;
        app.exit(1);
      });
    }
  });
}
