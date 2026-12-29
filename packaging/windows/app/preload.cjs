'use strict';
// Minimal, context-isolated bridge. The renderer gets file dialogs, print and clipboard only;
// it never receives Node, Electron, filesystem paths, or raw IPC.
const { contextBridge, ipcRenderer } = require('electron');

async function invoke(channel, payload) {
  try { return await ipcRenderer.invoke(channel, payload); }
  catch (error) { return { ok: false, error: error && error.message ? error.message : '桌面功能调用失败' }; }
}

contextBridge.exposeInMainWorld('ShixiPlatform', {
  async exportJson(fileName, text) {
    return { handled: true, ...(await invoke('shixi:export-json', { fileName, text })) };
  },
  async importJson() {
    return { handled: true, ...(await invoke('shixi:import-json')) };
  },
  async printPage() {
    const result = await invoke('shixi:print');
    return Boolean(result && result.ok);
  },
  async copyText(text) {
    const result = await invoke('shixi:copy', { text });
    return Boolean(result && result.ok);
  },
  async getUpdateStatus() {
    return invoke('shixi:update-status');
  },
  async installHotfix(payload) {
    return invoke('shixi:install-hotfix', payload);
  },
  async ackHotfix() {
    return invoke('shixi:ack-hotfix');
  },
  async reloadHotfix() {
    const result = await invoke('shixi:reload-hotfix');
    return result === true;
  },
  async clearHotfix() {
    return invoke('shixi:clear-hotfix');
  },
});
