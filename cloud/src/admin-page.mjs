// Self-contained admin SPA served at GET /admin. No external CDN, fonts, or scripts.
// The inline client script uses only string concatenation and escapes all API data.

export function renderAdminPage() {
  return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>管理后台 · 时隙卡册</title>
<style>
:root {
  --paper: #f3ead9; --paper-2: #fbf6eb; --ink: #20322f; --muted: #756e5d;
  --teal: #1c5550; --teal-deep: #123d3a; --teal-2: #2f7067; --gold: #b38a45;
  --line: rgba(28, 85, 80, .18); --line-2: rgba(28, 85, 80, .34);
  --danger: #a33b2b; --ok: #2f6d52;
  --shadow: 0 18px 50px rgba(56, 42, 22, .12);
  --sans: "Noto Sans SC", "PingFang SC", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
  --serif: "Noto Serif SC", "Songti SC", "STSong", Georgia, serif;
  --mono: "SFMono-Regular", Consolas, "Liberation Mono", monospace;
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
html { -webkit-text-size-adjust: 100%; }
body {
  margin: 0; min-height: 100vh; color: var(--ink); font-family: var(--sans); line-height: 1.55;
  background-color: var(--paper);
  background-image: radial-gradient(circle at 8% 0%, rgba(255,250,238,.85), transparent 34rem), repeating-linear-gradient(0deg, rgba(80,60,35,.025) 0 1px, transparent 1px 4px);
}
button, input, textarea, select { font: inherit; }
button { cursor: pointer; }
a { color: var(--teal); }
code { font-family: var(--mono); }
.no-scroll { overflow: hidden; }
.eyebrow { margin: 0 0 5px; color: #8b6629; font-size: 10px; font-weight: 800; letter-spacing: .2em; }
.btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-height: 36px; padding: 7px 13px;
  border: 1px solid var(--line-2); border-radius: 9px; color: var(--teal-deep); background: rgba(255,252,245,.8);
  font-size: 13px; font-weight: 650; line-height: 1.2; white-space: nowrap; transition: background .15s, transform .15s, box-shadow .15s;
}
.btn:hover { background: #fffaf0; transform: translateY(-1px); box-shadow: 0 5px 14px rgba(40,40,25,.08); }
.btn:active { transform: translateY(0); }
.btn.primary { border-color: var(--teal); color: #fbf3e3; background: linear-gradient(135deg, var(--teal), var(--teal-deep)); box-shadow: 0 6px 16px rgba(18,61,58,.2); }
.btn.primary:hover { background: linear-gradient(135deg, #24665f, var(--teal-deep)); }
.btn.ghost { background: transparent; }
.btn.danger { border-color: rgba(163,59,43,.35); color: var(--danger); background: rgba(255,248,243,.65); }
.btn.danger:hover { background: rgba(255,236,230,.9); }
.btn.small { min-height: 30px; padding: 4px 9px; font-size: 12px; border-radius: 7px; }
.btn:disabled { opacity: .55; cursor: wait; transform: none; }
.login-view { min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px; }
.login-card { width: min(430px, 100%); padding: 36px 34px 30px; border: 1px solid rgba(95,72,38,.22); border-radius: 22px; background: linear-gradient(145deg, rgba(253,249,241,.97), rgba(244,234,215,.95)); box-shadow: var(--shadow); }
.login-brand { display: flex; align-items: center; gap: 11px; margin-bottom: 26px; font-family: var(--serif); color: var(--teal-deep); font-size: 20px; font-weight: 800; letter-spacing: .08em; }
.brand-mark { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 11px 4px 11px 4px; color: #f8eed9; background: linear-gradient(135deg, var(--teal), var(--teal-deep)); font-family: var(--serif); font-size: 20px; }
.login-card h1 { margin: 0 0 6px; font-family: var(--serif); font-size: 28px; color: var(--teal-deep); }
.login-card p { margin: 0 0 20px; color: var(--muted); font-size: 13px; }
.field-label { display: block; margin: 0 0 6px; color: var(--muted); font-size: 12px; font-weight: 650; }
.input { width: 100%; padding: 9px 11px; border: 1px solid var(--line-2); border-radius: 9px; color: var(--ink); background: rgba(255,252,245,.85); outline: none; }
.input:focus { border-color: var(--teal); box-shadow: 0 0 0 3px rgba(28,85,80,.12); }
textarea.input { min-height: 88px; resize: vertical; font-family: var(--mono); font-size: 12px; line-height: 1.55; }
.login-card .input { font-size: 16px; padding: 11px 13px; }
.login-submit { width: 100%; min-height: 43px; margin-top: 14px; font-size: 14px; }
.login-error { min-height: 22px; margin: 10px 0 0 !important; color: var(--danger) !important; font-size: 12px !important; }
.app-topbar { position: sticky; top: 0; z-index: 30; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px clamp(14px, 3vw, 32px); background: rgba(247,240,226,.93); border-bottom: 1px solid var(--line); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
.topbar-brand { display: inline-flex; align-items: center; gap: 10px; font-family: var(--serif); font-size: 18px; font-weight: 800; color: var(--teal-deep); letter-spacing: .07em; }
.topbar-brand small { margin-left: 7px; color: var(--muted); font-family: var(--sans); font-size: 11px; font-weight: 500; letter-spacing: .08em; }
.topbar-tools { display: flex; align-items: center; gap: 8px; }
.topbar-tools a { font-size: 12px; text-decoration: none; padding: 6px 8px; }
.tabs { position: sticky; top: 57px; z-index: 25; display: flex; gap: 4px; overflow-x: auto; padding: 0 clamp(14px, 3vw, 32px); background: rgba(247,240,226,.94); border-bottom: 1px solid var(--line); -webkit-overflow-scrolling: touch; }
.tab { flex: none; padding: 12px 14px 10px; border: 0; border-bottom: 3px solid transparent; color: var(--muted); background: transparent; font-size: 13px; font-weight: 650; white-space: nowrap; }
.tab:hover { color: var(--teal); }
.tab.is-active { color: var(--teal-deep); border-bottom-color: var(--gold); }
.content { width: min(1260px, calc(100% - 28px)); margin: 0 auto; padding: 24px 0 50px; }
.panel { animation: fadeIn .2s ease; }
@keyframes fadeIn { from { opacity: .4; transform: translateY(3px); } to { opacity: 1; transform: none; } }
.panel-head { display: flex; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; gap: 14px; margin-bottom: 14px; }
.panel-head h1 { margin: 0 0 4px; color: var(--teal-deep); font-family: var(--serif); font-size: 25px; }
.muted { margin: 0; color: var(--muted); font-size: 12px; }
.actions { display: flex; flex-wrap: wrap; gap: 7px; }
.toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 12px; padding: 10px; border: 1px solid var(--line); border-radius: 12px; background: rgba(255,252,245,.45); }
.toolbar .input { width: auto; min-width: 150px; flex: 1 1 180px; padding: 8px 10px; font-size: 13px; }
.toolbar .input.select { flex: 0 1 170px; }
.toolbar .count { margin-left: auto; color: var(--muted); font-size: 12px; white-space: nowrap; }
.table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 13px; background: rgba(253,249,241,.68); box-shadow: 0 8px 26px rgba(60,45,25,.05); }
table { width: 100%; border-collapse: collapse; font-size: 13px; }
th { padding: 10px 11px; color: var(--muted); background: rgba(28,85,80,.055); font-size: 11px; font-weight: 700; letter-spacing: .06em; text-align: left; white-space: nowrap; }
td { padding: 10px 11px; border-top: 1px solid rgba(28,85,80,.1); vertical-align: top; }
tbody tr:hover td { background: rgba(255,252,244,.6); }
.cell-title { color: var(--ink); font-weight: 700; }
.cell-sub { margin-top: 2px; color: var(--muted); font-size: 11px; overflow-wrap: anywhere; }
.cell-ellipsis { max-width: 310px; color: #4a5b55; font-size: 12px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.ops { display: flex; flex-wrap: wrap; gap: 5px; min-width: 150px; }
.chip { display: inline-flex; align-items: center; padding: 2px 8px; border: 1px solid var(--line); border-radius: 999px; color: var(--teal); background: rgba(255,252,244,.6); font-size: 11px; line-height: 1.5; white-space: nowrap; }
.chip.gold { color: #7e5b22; border-color: rgba(179,138,69,.4); background: rgba(248,234,202,.45); }
.chip.on { color: var(--ok); border-color: rgba(47,109,82,.35); background: rgba(230,243,233,.6); }
.chip.off { color: var(--danger); border-color: rgba(163,59,43,.3); background: rgba(255,235,228,.5); }
.empty { padding: 34px 18px; text-align: center; color: var(--muted); font-size: 13px; }
.toast { position: fixed; left: 50%; bottom: 26px; z-index: 200; max-width: min(560px, calc(100% - 32px)); padding: 10px 16px; border-radius: 10px; color: #fbf4e6; background: rgba(24,48,45,.94); box-shadow: 0 12px 36px rgba(15,30,28,.3); font-size: 13px; opacity: 0; transform: translate(-50%, 12px); pointer-events: none; transition: opacity .2s, transform .2s; }
.toast.show { opacity: 1; transform: translate(-50%, 0); }
.toast.error { background: rgba(132,45,34,.96); }
.toast.ok { background: rgba(35,88,66,.96); }
.modal-backdrop { position: fixed; inset: 0; z-index: 120; display: flex; align-items: center; justify-content: center; padding: 20px; background: rgba(17,31,29,.58); -webkit-backdrop-filter: blur(4px); backdrop-filter: blur(4px); }
.modal { width: min(820px, 100%); max-height: min(88vh, 900px); display: flex; flex-direction: column; border: 1px solid rgba(95,72,38,.25); border-radius: 17px; background: linear-gradient(145deg, #fdf9f0, #f4ebd9); box-shadow: 0 28px 90px rgba(15,28,26,.35); overflow: hidden; }
.modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 18px; border-bottom: 1px solid var(--line); background: rgba(255,251,242,.65); }
.modal-head h2 { margin: 0; color: var(--teal-deep); font-family: var(--serif); font-size: 20px; }
.icon-btn { width: 32px; height: 32px; border: 1px solid var(--line); border-radius: 50%; color: var(--muted); background: transparent; font-size: 22px; line-height: 1; }
.icon-btn:hover { color: var(--teal-deep); background: rgba(255,250,240,.7); }
.modal-body { padding: 16px 18px 18px; overflow-y: auto; }
.form-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 11px 12px; }
.field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.field.full { grid-column: 1 / -1; }
.field > span { color: var(--muted); font-size: 11px; font-weight: 650; }
.field .input { font-size: 13px; }
.field textarea.input { min-height: 76px; }
.field-hint { color: var(--muted); font-size: 11px; }
.modal-actions { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; margin-top: 16px; }
.import-paste { width: 100%; min-height: 250px; }
.parse-box { margin-bottom: 14px; border: 1px solid var(--line); border-radius: 12px; background: rgba(255, 251, 242, .6); overflow: hidden; }
.parse-box > summary { padding: 10px 13px; cursor: pointer; color: var(--teal-deep); font-size: 13px; font-weight: 700; background: rgba(28, 85, 80, .05); }
.parse-box[open] > summary { border-bottom: 1px solid var(--line); }
.parse-body { padding: 11px 12px 12px; }
.parse-text { width: 100%; min-height: 120px; font-family: var(--mono); font-size: 12px; }
.parse-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 9px; margin-top: 8px; }
.parse-status { color: var(--muted); font-size: 12px; line-height: 1.5; }
.parse-status.is-ok { color: var(--ok); }
.parse-status.is-error { color: var(--danger); }
.temp-pass { margin: 14px 0 4px; padding: 14px; border: 1px dashed var(--line-2); border-radius: 11px; text-align: center; background: rgba(255,252,244,.7); }
.temp-pass code { color: var(--teal-deep); font-size: 24px; font-weight: 800; letter-spacing: .12em; word-break: break-all; }
.login-note { margin-top: 16px !important; color: var(--muted) !important; font-size: 11px !important; text-align: center; }
@media (max-width: 720px) {
  .content { width: calc(100% - 18px); padding-top: 16px; }
  .app-topbar { padding: 8px 10px; }
  .topbar-brand { font-size: 16px; }
  .topbar-brand small { display: none; }
  .tabs { top: 53px; padding: 0 8px; }
  .tab { padding: 11px 11px 9px; font-size: 12px; }
  .panel-head h1 { font-size: 22px; }
  .toolbar { padding: 8px; }
  .toolbar .count { flex-basis: 100%; margin-left: 0; }
  .modal-backdrop { padding: 10px; align-items: flex-end; }
  .modal { max-height: 92vh; border-radius: 15px 15px 10px 10px; }
  .form-grid { grid-template-columns: 1fr; }
  .field.full { grid-column: auto; }
  .login-card { padding: 28px 22px 24px; }
  .ops { min-width: 120px; }
}
</style>
</head>
<body>
<div id="login-view" class="login-view">
  <div class="login-card">
    <div class="login-brand"><span class="brand-mark">隙</span><span>时隙卡册 · 云端驿站</span></div>
    <h1>管理员登录</h1>
    <p>请输入管理员口令。口令只提交到云端校验，登录状态保存在 HttpOnly Cookie 中。</p>
    <form id="login-form" autocomplete="off">
      <label class="field-label" for="admin-password">管理员口令</label>
      <input class="input" id="admin-password" name="password" type="password" autocomplete="current-password" placeholder="请输入口令" required>
      <button class="btn primary login-submit" type="submit">进入管理后台</button>
      <p id="login-error" class="login-error" role="alert"></p>
    </form>
    <p class="login-note">仅限授权管理员使用 · <a href="/">返回首页</a></p>
  </div>
</div>

<main id="app-view" hidden>
  <header class="app-topbar">
    <div class="topbar-brand"><span class="brand-mark">隙</span><span>时隙卡册<small>管理后台</small></span></div>
    <div class="topbar-tools">
      <a href="/" target="_blank" rel="noopener">打开首页 ↗</a>
      <button class="btn ghost small" id="logout-button" type="button">退出登录</button>
    </div>
  </header>
  <nav class="tabs" id="tabs" aria-label="后台功能">
    <button class="tab is-active" type="button" data-tab="skills" role="tab">官方技能库</button>
    <button class="tab" type="button" data-tab="items" role="tab">官方物品库</button>
    <button class="tab" type="button" data-tab="workshop" role="tab">创意工坊管理</button>
    <button class="tab" type="button" data-tab="shares" role="tab">云端分享卡</button>
    <button class="tab" type="button" data-tab="users" role="tab">注册用户</button>
    <button class="tab" type="button" data-tab="parties" role="tab">跑团小队</button>
  </nav>
  <div class="content">
    <section class="panel" id="panel-skills" data-panel="skills">
      <div class="panel-head">
        <div><p class="eyebrow">OFFICIAL SKILLS</p><h1>官方技能库</h1><p class="muted">搜索、筛选、编辑或导入导出完整 JSON 快照；每次改动自动重算版本哈希。</p></div>
        <div class="actions">
          <button class="btn primary" type="button" data-action="skill-new">＋ 新增技能</button>
          <button class="btn" type="button" data-action="skill-import">导入 JSON 快照</button>
          <button class="btn" type="button" data-action="skill-export">导出最新快照</button>
        </div>
      </div>
      <form class="toolbar" id="skill-filter-form">
        <input class="input" id="skill-q" type="search" placeholder="搜索名称、效果、标签…" aria-label="搜索官方技能">
        <select class="input select" id="skill-profession" aria-label="按职业筛选"><option value="">全部职业</option></select>
        <button class="btn ghost" type="submit">筛选</button>
        <span class="count" id="skills-count"></span>
      </form>
      <div class="table-wrap" id="skills-list"></div>
    </section>

    <section class="panel" id="panel-items" data-panel="items" hidden>
      <div class="panel-head">
        <div><p class="eyebrow">OFFICIAL ITEMS</p><h1>官方物品库</h1><p class="muted">维护物品条目、分类与标价；导入或导出与桌面端同构的快照。</p></div>
        <div class="actions">
          <button class="btn primary" type="button" data-action="item-new">＋ 新增物品</button>
          <button class="btn" type="button" data-action="item-import">导入 JSON 快照</button>
          <button class="btn" type="button" data-action="item-export">导出最新快照</button>
        </div>
      </div>
      <form class="toolbar" id="item-filter-form">
        <input class="input" id="item-q" type="search" placeholder="搜索名称、简介、效果、标价…" aria-label="搜索官方物品">
        <select class="input select" id="item-sheet" aria-label="按分类筛选"><option value="">全部分类</option></select>
        <button class="btn ghost" type="submit">筛选</button>
        <span class="count" id="items-count"></span>
      </form>
      <div class="table-wrap" id="items-list"></div>
    </section>

    <section class="panel" id="panel-workshop" data-panel="workshop" hidden>
      <div class="panel-head">
        <div><p class="eyebrow">CREATIVE WORKSHOP</p><h1>创意工坊管理</h1><p class="muted">查看全部作品（含已隐藏），可隐藏 / 恢复、永久删除，或将技能 / 物品作品收录进官方库。</p></div>
        <div class="actions"><button class="btn" type="button" data-action="refresh">刷新列表</button></div>
      </div>
      <form class="toolbar" id="workshop-filter-form">
        <input class="input" id="workshop-q" type="search" placeholder="搜索标题、作者、摘要…" aria-label="搜索工坊作品">
        <select class="input select" id="workshop-kind" aria-label="按类型筛选">
          <option value="">全部类型</option><option value="skill">技能</option><option value="item">物品</option>
        </select>
        <button class="btn ghost" type="submit">筛选</button>
        <span class="count" id="workshop-count"></span>
      </form>
      <div class="table-wrap" id="workshop-list"></div>
    </section>

    <section class="panel" id="panel-shares" data-panel="shares" hidden>
      <div class="panel-head">
        <div><p class="eyebrow">SHARED CHARACTER CARDS</p><h1>云端分享卡</h1><p class="muted">所有玩家发布的只读角色卡。可通过短码预览网页卡，或直接删除违规 / 失效分享。</p></div>
        <div class="actions"><button class="btn" type="button" data-action="refresh">刷新列表</button></div>
      </div>
      <div class="table-wrap" id="shares-list"></div>
    </section>

    <section class="panel" id="panel-users" data-panel="users" hidden>
      <div class="panel-head">
        <div><p class="eyebrow">REGISTERED USERS</p><h1>注册用户</h1><p class="muted">查看注册邮箱、昵称与账号状态；可生成临时新密码，或禁用 / 启用账号。</p></div>
        <div class="actions"><button class="btn" type="button" data-action="refresh">刷新列表</button></div>
      </div>
      <div class="table-wrap" id="users-list"></div>
    </section>

    <section class="panel" id="panel-parties" data-panel="parties" hidden>
      <div class="panel-head">
        <div><p class="eyebrow">ADVENTURING PARTIES</p><h1>跑团小队</h1><p class="muted">查看全部小队、成员数与更新时间；可打开 GM 视角总览页预览，或强制解散小队（不会删除任何角色卡）。</p></div>
        <div class="actions"><button class="btn" type="button" data-action="refresh">刷新列表</button></div>
      </div>
      <div class="table-wrap" id="parties-list"></div>
    </section>
  </div>
</main>

<div id="modal-backdrop" class="modal-backdrop" hidden>
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
    <div class="modal-head"><h2 id="modal-title"></h2><button class="icon-btn" type="button" id="modal-close" aria-label="关闭">×</button></div>
    <div class="modal-body" id="modal-body"></div>
  </div>
</div>
<div id="toast" class="toast" role="status" aria-live="polite"></div>

<script>
(function () {
  'use strict';

  var state = {
    tab: 'skills',
    skills: { items: [], professions: [], q: '', profession: '' },
    items: { items: [], sheets: [], q: '', sheet: '' },
    workshop: { items: [], q: '', kind: '' },
    shares: { items: [] },
    users: { items: [] },
    parties: { items: [] }
  };
  var toastTimer = 0;

  function byId(id) { return document.getElementById(id); }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch];
    });
  }

  function text(value) { return String(value === null || value === undefined ? '' : value); }

  function truncate(value, max) {
    var s = text(value).trim();
    return s.length > max ? s.slice(0, max) + '…' : s;
  }

  function formatTime(value) {
    var s = text(value);
    if (!s) return '—';
    return s.slice(0, 16).replace('T', ' ');
  }

  function splitTags(value) {
    return text(value).split(/[,，、;；]+/).map(function (part) { return part.trim(); }).filter(Boolean);
  }

  function parseJsonObject(value, label) {
    var raw = text(value).trim();
    if (!raw) return {};
    var parsed;
    try { parsed = JSON.parse(raw); } catch (error) { throw new Error(label + ' 不是合法 JSON：' + error.message); }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(label + ' 必须是 JSON 对象。');
    return parsed;
  }

  function api(path, options) {
    options = options || {};
    var headers = { 'Accept': 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    var init = { method: options.method || 'GET', credentials: 'same-origin', headers: headers };
    if (options.body !== undefined) init.body = JSON.stringify(options.body);
    return fetch('/api/cloud/v1' + path, init).then(function (response) {
      return response.text().then(function (bodyText) {
        var data = null;
        try { data = bodyText ? JSON.parse(bodyText) : null; } catch (error) { data = null; }
        if (!response.ok) {
          var rawError = data ? data.error : '';
          var message = '';
          if (rawError && typeof rawError === 'object') message = rawError.message || JSON.stringify(rawError);
          else message = rawError || (data && data.message) || '';
          if (!message) message = '请求失败（HTTP ' + response.status + '）';
          var error = new Error(message);
          error.status = response.status;
          throw error;
        }
        return data || {};
      });
    });
  }

  function setToast(message, kind) {
    var el = byId('toast');
    el.textContent = text(message);
    el.className = 'toast show' + (kind ? ' ' + kind : '');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { el.className = 'toast'; }, 3600);
  }

  function copyText(value) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(value);
    return new Promise(function (resolve, reject) {
      var area = document.createElement('textarea');
      area.value = value;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.top = '-1000px';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (error) { ok = false; }
      document.body.removeChild(area);
      if (ok) resolve(); else reject(new Error('复制失败，请手动选择文本复制。'));
    });
  }

  function showLogin(message) {
    closeModal();
    byId('app-view').hidden = true;
    byId('login-view').hidden = false;
    var error = byId('login-error');
    error.textContent = message || '';
    window.setTimeout(function () { var input = byId('admin-password'); if (input) input.focus(); }, 30);
  }

  function showApp() {
    byId('login-view').hidden = true;
    byId('app-view').hidden = false;
    loadTab(state.tab);
  }

  function setActiveTab(tab) {
    state.tab = tab;
    var tabs = document.querySelectorAll('#tabs [data-tab]');
    Array.prototype.forEach.call(tabs, function (button) {
      var active = button.getAttribute('data-tab') === tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    var panels = document.querySelectorAll('[data-panel]');
    Array.prototype.forEach.call(panels, function (panel) {
      panel.hidden = panel.getAttribute('data-panel') !== tab;
    });
  }

  function loadTab(tab) {
    var loader = tab === 'skills' ? loadSkills : tab === 'items' ? loadItems : tab === 'workshop' ? loadWorkshop : tab === 'shares' ? loadShares : tab === 'parties' ? loadParties : loadUsers;
    return Promise.resolve().then(loader).catch(function (error) {
      if (error && (error.status === 401 || error.status === 403)) showLogin('管理员登录已失效，请重新登录。');
      else setToast(error && error.message ? error.message : '加载失败', 'error');
    });
  }

  function openModal(title, html) {
    byId('modal-title').textContent = title;
    byId('modal-body').innerHTML = html;
    byId('modal-backdrop').hidden = false;
    document.body.classList.add('no-scroll');
    var first = byId('modal-body').querySelector('input, textarea, select');
    if (first) window.setTimeout(function () { first.focus(); }, 30);
  }

  function closeModal() {
    var backdrop = byId('modal-backdrop');
    if (!backdrop) return;
    backdrop.hidden = true;
    byId('modal-body').innerHTML = '';
    document.body.classList.remove('no-scroll');
  }

  function optionList(items, valueKey, labelKey, current) {
    var html = '';
    items.forEach(function (item) {
      var value = text(item[valueKey]);
      html += '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(item[labelKey]) + '</option>';
    });
    return html;
  }

  function fillSkillProfessions() {
    var select = byId('skill-profession');
    if (!select) return;
    var current = state.skills.profession;
    select.innerHTML = '<option value="">全部职业</option>' + state.skills.professions.map(function (p) {
      return '<option value="' + esc(p.code) + '"' + (text(p.code) === current ? ' selected' : '') + '>' + esc(text(p.name || p.code) + '（' + text(p.count || 0) + '）') + '</option>';
    }).join('');
  }

  function fillItemSheets() {
    var select = byId('item-sheet');
    if (!select) return;
    var current = state.items.sheet;
    select.innerHTML = '<option value="">全部分类</option>' + state.items.sheets.map(function (s) {
      var value = text(s.code || s.name);
      return '<option value="' + esc(value) + '"' + (value === current ? ' selected' : '') + '>' + esc(text(s.name || s.code) + '（' + text(s.count || 0) + '）') + '</option>';
    }).join('');
  }

  function renderSkills() {
    var list = state.skills.items || [];
    var box = byId('skills-list');
    byId('skills-count').textContent = '共 ' + list.length + ' 条';
    if (!list.length) { box.innerHTML = '<div class="empty">没有匹配的技能。可以调整搜索条件，或导入 JSON 快照。</div>'; return; }
    var rows = list.map(function (row) {
      var tags = Array.isArray(row.tags) ? row.tags.join('、') : '';
      var effect = row.effect || row.notes || row.rawText || '';
      return '<tr>' +
        '<td><div class="cell-title">' + esc(row.name) + '</div><div class="cell-sub">' + esc(row.id) + '</div></td>' +
        '<td><span class="chip gold">' + esc(row.profession) + '</span><div class="cell-sub">' + esc(row.professionCode) + '</div></td>' +
        '<td>' + (tags ? '<div class="cell-sub">' + esc(truncate(tags, 60)) + '</div>' : '<span class="muted">—</span>') + '</td>' +
        '<td><div class="cell-ellipsis">' + esc(truncate(effect, 140)) + '</div></td>' +
        '<td><div class="ops">' +
          '<button class="btn small" type="button" data-action="skill-edit" data-id="' + esc(row.id) + '">编辑</button>' +
          '<button class="btn small danger" type="button" data-action="skill-delete" data-id="' + esc(row.id) + '">删除</button>' +
        '</div></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>技能</th><th>职业</th><th>标签</th><th>效果摘要</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderItems() {
    var list = state.items.items || [];
    var box = byId('items-list');
    byId('items-count').textContent = '共 ' + list.length + ' 条';
    if (!list.length) { box.innerHTML = '<div class="empty">没有匹配的物品。可以调整搜索条件，或导入 JSON 快照。</div>'; return; }
    var rows = list.map(function (row) {
      var priceRaw = row.price && typeof row.price === 'object' ? (row.price.raw || '—') : '—';
      var effect = row.effect || row.summary || row.notes || row.rawText || '';
      return '<tr>' +
        '<td><div class="cell-title">' + esc(row.name) + '</div><div class="cell-sub">' + esc(row.id) + '</div></td>' +
        '<td><span class="chip">' + esc(row.sheetName || '未分类') + '</span><div class="cell-sub">' + esc(row.sheetCode) + '</div></td>' +
        '<td><div class="cell-sub">' + esc([row.quality, row.type].filter(Boolean).join(' · ') || '—') + '</div></td>' +
        '<td><div class="cell-sub">' + esc(priceRaw) + '</div></td>' +
        '<td><div class="cell-ellipsis">' + esc(truncate(effect, 140)) + '</div></td>' +
        '<td><div class="ops">' +
          '<button class="btn small" type="button" data-action="item-edit" data-id="' + esc(row.id) + '">编辑</button>' +
          '<button class="btn small danger" type="button" data-action="item-delete" data-id="' + esc(row.id) + '">删除</button>' +
        '</div></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>物品</th><th>分类</th><th>品质 · 类型</th><th>标价</th><th>简介 / 效果</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderWorkshop() {
    var list = state.workshop.items || [];
    var box = byId('workshop-list');
    byId('workshop-count').textContent = '共 ' + list.length + ' 件';
    if (!list.length) { box.innerHTML = '<div class="empty">工坊里还没有符合条件的作品。</div>'; return; }
    var rows = list.map(function (row) {
      var kindLabel = row.kind === 'skill' ? '技能' : row.kind === 'item' ? '物品' : text(row.kind);
      var statusText = row.status === 'published' ? '已发布' : row.status === 'hidden' ? '已隐藏' : text(row.status);
      var statusClass = row.status === 'published' ? 'on' : 'off';
      var summary = row.summary || (row.tags && row.tags.join('、')) || '';
      var payloadText = '';
      try { payloadText = JSON.stringify(row.payload); } catch (error) { payloadText = ''; }
      var actions = '<button class="btn small" type="button" data-action="' + (row.status === 'hidden' ? 'workshop-restore' : 'workshop-hide') + '" data-id="' + esc(row.id) + '">' + (row.status === 'hidden' ? '恢复' : '隐藏') + '</button>';
      if (row.kind === 'skill' || row.kind === 'item') {
        actions += '<button class="btn small primary" type="button" data-action="workshop-promote" data-id="' + esc(row.id) + '">收录进官方库</button>';
      }
      actions += '<button class="btn small danger" type="button" data-action="workshop-delete" data-id="' + esc(row.id) + '">永久删除</button>';
      return '<tr>' +
        '<td><div class="cell-title">' + esc(row.title) + '</div><div class="cell-sub">' + esc(row.id) + '</div></td>' +
        '<td><span class="chip">' + esc(kindLabel) + '</span></td>' +
        '<td>' + esc(row.authorName || '—') + '<div class="cell-sub">下载 ' + esc(row.downloads || 0) + ' 次</div></td>' +
        '<td><span class="chip ' + statusClass + '">' + esc(statusText) + '</span>' + (row.professionCode ? '<div class="cell-sub">' + esc(row.professionCode) + '</div>' : '') + '</td>' +
        '<td><div class="cell-ellipsis">' + esc(truncate(summary || payloadText, 160)) + '</div></td>' +
        '<td><div class="cell-sub">' + esc(formatTime(row.updatedAt)) + '</div></td>' +
        '<td><div class="ops">' + actions + '</div></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>作品</th><th>类型</th><th>作者 / 下载</th><th>状态</th><th>摘要 / 数据</th><th>更新时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderShares() {
    var list = state.shares.items || [];
    var box = byId('shares-list');
    if (!list.length) { box.innerHTML = '<div class="empty">还没有玩家发布云端角色卡。</div>'; return; }
    var rows = list.map(function (row) {
      var code = text(row.code);
      var href = '/s/' + encodeURIComponent(code);
      return '<tr>' +
        '<td><div class="cell-title"><code>' + esc(code) + '</code></div><div class="cell-sub">' + esc(row.id || '') + '</div></td>' +
        '<td>' + esc(row.name || '未命名角色') + '<div class="cell-sub">' + esc([row.profession, row.level ? 'Lv.' + row.level : ''].filter(Boolean).join(' · ')) + '</div></td>' +
        '<td>' + esc(row.authorName || '—') + '</td>' +
        '<td>' + esc(row.views || 0) + '</td>' +
        '<td><div class="cell-sub">' + esc(formatTime(row.updatedAt)) + '</div></td>' +
        '<td><div class="ops">' +
          '<a class="btn small" href="' + esc(href) + '" target="_blank" rel="noopener">预览 ↗</a>' +
          '<button class="btn small danger" type="button" data-action="share-delete" data-id="' + esc(code) + '">删除</button>' +
        '</div></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>短码</th><th>角色名 / 职业</th><th>作者</th><th>浏览量</th><th>更新时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderUsers() {
    var list = state.users.items || [];
    var box = byId('users-list');
    if (!list.length) { box.innerHTML = '<div class="empty">还没有玩家注册账号。</div>'; return; }
    var rows = list.map(function (row) {
      var disabled = !!row.disabled;
      return '<tr>' +
        '<td><div class="cell-title">' + esc(row.nickname || '未命名') + '</div><div class="cell-sub">' + esc(row.id) + '</div></td>' +
        '<td>' + esc(row.email) + '</td>' +
        '<td><span class="chip ' + (disabled ? 'off' : 'on') + '">' + (disabled ? '已禁用' : '正常') + '</span></td>' +
        '<td><div class="cell-sub">' + esc(formatTime(row.createdAt)) + '</div></td>' +
        '<td><div class="ops">' +
          '<button class="btn small" type="button" data-action="user-reset" data-id="' + esc(row.id) + '">重置密码</button>' +
          '<button class="btn small ' + (disabled ? '' : 'danger') + '" type="button" data-action="user-toggle" data-id="' + esc(row.id) + '" data-next="' + (disabled ? '0' : '1') + '">' + (disabled ? '启用账号' : '禁用账号') + '</button>' +
        '</div></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>昵称</th><th>邮箱</th><th>状态</th><th>注册时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  function renderParties() {
    var list = state.parties.items || [];
    var box = byId('parties-list');
    if (!list.length) { box.innerHTML = '<div class="empty">还没有玩家创建跑团小队。</div>'; return; }
    var rows = list.map(function (row) {
      var code = text(row.code);
      var href = '/p/' + encodeURIComponent(code);
      return '<tr>' +
        '<td><div class="cell-title"><code>' + esc(code) + '</code></div><div class="cell-sub">' + esc(truncate(row.description || '', 90)) + '</div></td>' +
        '<td>' + esc(row.name || '未命名小队') + '</td>' +
        '<td>' + esc(row.gmName || '—') + '<div class="cell-sub">创建者 ' + esc(row.creatorName || '—') + '</div></td>' +
        '<td>' + esc(row.memberCount || 0) + '</td>' +
        '<td><div class="cell-sub">' + esc(formatTime(row.updatedAt)) + '</div></td>' +
        '<td><div class="ops">' +
          '<a class="btn small" href="' + esc(href) + '" target="_blank" rel="noopener">预览 ↗</a>' +
          '<button class="btn small danger" type="button" data-action="party-delete" data-id="' + esc(code) + '">删除</button>' +
        '</div></td></tr>';
    }).join('');
    box.innerHTML = '<table><thead><tr><th>小队码 / 简介</th><th>小队名称</th><th>GM / 创建者</th><th>成员数</th><th>更新时间</th><th>操作</th></tr></thead><tbody>' + rows + '</tbody></table>';
  }

  async function loadSkills() {
    var data = await api('/admin/skills?limit=500&offset=0&q=' + encodeURIComponent(state.skills.q) + '&profession=' + encodeURIComponent(state.skills.profession));
    state.skills.items = data.items || [];
    state.skills.professions = data.professions || [];
    fillSkillProfessions();
    renderSkills();
  }

  async function loadItems() {
    var data = await api('/admin/items?limit=500&offset=0&q=' + encodeURIComponent(state.items.q) + '&sheet=' + encodeURIComponent(state.items.sheet));
    state.items.items = data.items || [];
    state.items.sheets = data.sheets || [];
    fillItemSheets();
    renderItems();
  }

  async function loadWorkshop() {
    var data = await api('/admin/workshop?limit=200&q=' + encodeURIComponent(state.workshop.q) + '&kind=' + encodeURIComponent(state.workshop.kind));
    state.workshop.items = data.items || [];
    renderWorkshop();
  }

  async function loadShares() {
    var data = await api('/admin/shares');
    state.shares.items = data.items || [];
    renderShares();
  }

  async function loadParties() {
    var data = await api('/admin/parties');
    state.parties.items = data.items || [];
    renderParties();
  }

  async function loadUsers() {
    var data = await api('/admin/users');
    state.users.items = data.items || [];
    renderUsers();
  }

  function loadForTab(tab) {
    if (tab === 'skills') return loadSkills();
    if (tab === 'items') return loadItems();
    if (tab === 'workshop') return loadWorkshop();
    if (tab === 'shares') return loadShares();
    if (tab === 'parties') return loadParties();
    return loadUsers();
  }

  function skillParseBox() {
    return '<details class="parse-box" open><summary>粘贴技能原文自动解析</summary><div class="parse-body">' +
      '<textarea class="input parse-text" id="skill-parse-raw" spellcheck="false" placeholder="在此粘贴技能原文，例如：〖练气法〗 / 被动效果：… / 主动效果：…"></textarea>' +
      '<div class="parse-actions"><button class="btn primary" type="button" id="skill-parse-btn">解析并填入表单</button>' +
      '<span class="parse-status" id="skill-parse-status" role="status">支持武者 / 科技战士 / 契约人 / 魔法师 / 异能者 / 秘器师自动识别，并回填职业专属栏目。</span></div>' +
      '</div></details>';
  }

  function itemParseBox() {
    return '<details class="parse-box" open><summary>粘贴物品原文自动解析</summary><div class="parse-body">' +
      '<textarea class="input parse-text" id="item-parse-raw" spellcheck="false" placeholder="在此粘贴物品原文，例如：【小还丹】 / 品质：绿色 / 类型：丹药 / 简介：… / 效果：…"></textarea>' +
      '<div class="parse-actions"><button class="btn primary" type="button" id="item-parse-btn">解析并填入表单</button>' +
      '<span class="parse-status" id="item-parse-status" role="status">支持自动识别分类、品质、类型、价格、简介、效果、备注及其他键值栏目。</span></div>' +
      '</div></details>';
  }

  function skillForm(row) {
    var editing = !!row;
    var item = row || { name: '', nameRaw: '', profession: '', professionCode: '', tags: [], effect: '', notes: '', rawText: '', fields: {}, source: {} };
    var tags = Array.isArray(item.tags) ? item.tags.join('、') : text(item.tags);
    var html = '<form id="modal-form">' + skillParseBox() + '<div class="form-grid">';
    if (!editing) {
      html += '<label class="field full"><span>条目 ID（留空自动生成）</span><input class="input" name="id" type="text" maxlength="160" placeholder="例如 skill-xxx" autocomplete="off"></label>';
    }
    html += '<label class="field"><span>名称 *</span><input class="input" name="name" type="text" required value="' + esc(item.name || '') + '"></label>';
    html += '<label class="field"><span>原始名称 nameRaw</span><input class="input" name="nameRaw" type="text" value="' + esc(item.nameRaw || '') + '"></label>';
    html += '<label class="field"><span>职业名称 *</span><input class="input" name="profession" type="text" required value="' + esc(item.profession || '') + '"></label>';
    html += '<label class="field"><span>职业代码 professionCode</span><input class="input" name="professionCode" type="text" value="' + esc(item.professionCode || '') + '" placeholder="wuzhe / mofashi ..."></label>';
    html += '<label class="field full"><span>标签（逗号或顿号分隔）</span><input class="input" name="tags" type="text" value="' + esc(tags) + '"></label>';
    html += '<label class="field full"><span>效果 effect</span><textarea class="input" name="effect" rows="3">' + esc(item.effect || '') + '</textarea></label>';
    html += '<label class="field"><span>备注 notes</span><textarea class="input" name="notes" rows="3">' + esc(item.notes || '') + '</textarea></label>';
    html += '<label class="field"><span>原文 rawText</span><textarea class="input" name="rawText" rows="3">' + esc(item.rawText || '') + '</textarea></label>';
    html += '<label class="field full"><span>详细栏目 fields（JSON 对象）</span><textarea class="input" name="fields" rows="5">' + esc(JSON.stringify(item.fields || {}, null, 2)) + '</textarea></label>';
    html += '<label class="field full"><span>来源 source（JSON 对象）</span><textarea class="input" name="source" rows="3">' + esc(JSON.stringify(item.source || {}, null, 2)) + '</textarea></label>';
    html += '</div><div class="modal-actions"><button class="btn" type="button" id="modal-cancel">取消</button><button class="btn primary" type="submit">' + (editing ? '保存修改' : '创建技能') + '</button></div></form>';
    return html;
  }

  function itemForm(row) {
    var editing = !!row;
    var item = row || { name: '', nameRaw: '', sheetName: '', sheetCode: '', kind: '', kindLabel: '', quality: '', type: '', summary: '', effect: '', notes: '', rawText: '', price: { raw: '未标价', kind: 'non_monetary', status: 'non_monetary', amount: null, currency: null, per: null }, fields: {}, source: {} };
    var html = '<form id="modal-form">' + itemParseBox() + '<div class="form-grid">';
    if (!editing) {
      html += '<label class="field full"><span>条目 ID（留空自动生成）</span><input class="input" name="id" type="text" maxlength="160" placeholder="例如 item-xxx" autocomplete="off"></label>';
    }
    html += '<label class="field"><span>名称 *</span><input class="input" name="name" type="text" required value="' + esc(item.name || '') + '"></label>';
    html += '<label class="field"><span>原始名称 nameRaw</span><input class="input" name="nameRaw" type="text" value="' + esc(item.nameRaw || '') + '"></label>';
    html += '<label class="field"><span>分类名称 sheetName</span><input class="input" name="sheetName" type="text" value="' + esc(item.sheetName || '') + '"></label>';
    html += '<label class="field"><span>分类代码 sheetCode</span><input class="input" name="sheetCode" type="text" value="' + esc(item.sheetCode || '') + '"></label>';
    html += '<label class="field"><span>类型代码 kind</span><input class="input" name="kind" type="text" value="' + esc(item.kind || '') + '"></label>';
    html += '<label class="field"><span>类型名称 kindLabel</span><input class="input" name="kindLabel" type="text" value="' + esc(item.kindLabel || '') + '"></label>';
    html += '<label class="field"><span>品质 quality</span><input class="input" name="quality" type="text" value="' + esc(item.quality || '') + '"></label>';
    html += '<label class="field"><span>物品类型 type</span><input class="input" name="type" type="text" value="' + esc(item.type || '') + '"></label>';
    html += '<label class="field full"><span>简介 summary</span><textarea class="input" name="summary" rows="2">' + esc(item.summary || '') + '</textarea></label>';
    html += '<label class="field full"><span>效果 effect</span><textarea class="input" name="effect" rows="3">' + esc(item.effect || '') + '</textarea></label>';
    html += '<label class="field"><span>备注 notes</span><textarea class="input" name="notes" rows="3">' + esc(item.notes || '') + '</textarea></label>';
    html += '<label class="field"><span>原文 rawText</span><textarea class="input" name="rawText" rows="3">' + esc(item.rawText || '') + '</textarea></label>';
    html += '<label class="field full"><span>价格 price（JSON 对象）</span><textarea class="input" name="price" rows="6">' + esc(JSON.stringify(item.price || {}, null, 2)) + '</textarea></label>';
    html += '<label class="field full"><span>字段 fields（JSON 对象）</span><textarea class="input" name="fields" rows="5">' + esc(JSON.stringify(item.fields || {}, null, 2)) + '</textarea></label>';
    html += '<label class="field full"><span>来源 source（JSON 对象）</span><textarea class="input" name="source" rows="3">' + esc(JSON.stringify(item.source || {}, null, 2)) + '</textarea></label>';
    html += '</div><div class="modal-actions"><button class="btn" type="button" id="modal-cancel">取消</button><button class="btn primary" type="submit">' + (editing ? '保存修改' : '创建物品') + '</button></div></form>';
    return html;
  }

  function readField(form, name) {
    var el = form.elements.namedItem(name);
    return el ? text(el.value) : '';
  }

  function bindModalCancel() {
    var cancel = byId('modal-cancel');
    if (cancel) cancel.addEventListener('click', closeModal);
  }

  var SKILL_PROFESSIONS = [
    { code: 'wuzhe', name: '武者', fields: [
      { key: '特征', label: '特征', role: 'tags' }, { key: '描述', label: '描述', role: 'description' },
      { key: '需求', label: '需求', role: 'meta' }, { key: '被动效果', label: '被动效果', role: 'effect' },
      { key: '主动效果', label: '主动效果', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' }
    ] },
    { code: 'keji', name: '科技战士', fields: [
      { key: '等级', label: '等级', role: 'meta' }, { key: '自身需求', label: '自身需求', role: 'meta' },
      { key: '设备需求', label: '设备需求', role: 'meta' }, { key: '效果', label: '效果', role: 'effect' },
      { key: 'ps', label: 'ps', role: 'notes' }
    ] },
    { code: 'qiyue', name: '契约人', fields: [
      { key: '代偿', label: '代偿', role: 'meta' }, { key: '约束', label: '约束', role: 'meta' },
      { key: '描述', label: '描述', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' }
    ] },
    { code: 'mofa', name: '魔法师', fields: [
      { key: '特征', label: '特征', role: 'tags' }, { key: '施法时间', label: '施法时间', role: 'meta' },
      { key: '施法距离', label: '施法距离', role: 'meta' }, { key: '其他条件', label: '其他条件', role: 'meta' },
      { key: '释放难度', label: '释放难度', role: 'meta' }, { key: '持续时间', label: '持续时间', role: 'meta' },
      { key: '效果', label: '效果', role: 'effect' }, { key: '相关法术&备注', label: '相关法术&备注', role: 'notes' }
    ] },
    { code: 'yineng', name: '异能者', fields: [
      { key: '特征', label: '特征', role: 'tags' }, { key: '学习条件', label: '学习条件', role: 'meta' },
      { key: '学派', label: '学派', role: 'meta' }, { key: '被动效果', label: '被动效果', role: 'effect' },
      { key: '主动效果', label: '主动效果', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' }
    ] },
    { code: 'miqi', name: '秘器师', fields: [
      { key: '品质', label: '品质', role: 'badge' }, { key: '特征', label: '特征', role: 'tags' },
      { key: '来源', label: '来源', role: 'meta' }, { key: '铸造魂力', label: '铸造魂力', role: 'meta' },
      { key: '消耗', label: '消耗', role: 'meta' }, { key: '冷却', label: '冷却', role: 'meta' },
      { key: '效果', label: '效果', role: 'effect' }, { key: 'ps', label: 'ps', role: 'notes' }
    ] }
  ];
  var SKILL_PROFESSION_MAP = {};
  SKILL_PROFESSIONS.forEach(function (p) { SKILL_PROFESSION_MAP[p.code] = p; });
  function withSkillNotes(map, notesKey) {
    ['ps', 'PS', 'Ps', '备注', '附注'].forEach(function (label) { map[label] = notesKey; });
    return map;
  }
  var SKILL_PARSE_CONFIG = {
    wuzhe: {
      labels: withSkillNotes({ '特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征', '学习条件': '需求', '需求': '需求', '使用条件': '需求', '被动效果': '被动效果', '被动': '被动效果', '主动效果': '主动效果', '主动': '主动效果', '效果': '主动效果' }, 'ps'),
      tags: '特征', description: '描述', body: '主动效果', multiline: { '需求': true }, numbered: '主动效果',
      missing: [['主动效果', '未识别到主动效果或效果正文，请确认粘贴的内容。']]
    },
    keji: {
      labels: withSkillNotes({ '等级': '等级', '自身需求': '自身需求', '设备需求': '设备需求', '效果': '效果' }, 'ps'),
      tags: null, description: null, body: '效果', multiline: {}, levelLine: '等级',
      missing: [['效果', '未识别到效果正文，请确认粘贴的内容。']]
    },
    qiyue: {
      labels: withSkillNotes({ '代偿': '代偿', '约束': '约束', '效果': '描述', '描述': '描述' }, 'ps'),
      tags: null, description: null, body: '描述', multiline: { '约束': true },
      missing: [['描述', '未识别到效果正文，请确认粘贴的内容。']]
    },
    mofa: {
      labels: withSkillNotes({
        '特征': '特征', '法术特征': '特征', '魔法特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征',
        '施法时间': '施法时间', '施法距离': '施法距离', '其他条件': '其他条件', '前提条件': '其他条件',
        '释放难度': '释放难度', '施法难度': '释放难度', '施放难度': '释放难度', '持续时间': '持续时间', '效果': '效果',
        '相关法术': '相关法术&备注', '相关法术&备注': '相关法术&备注', '相关法术＆备注': '相关法术&备注', '相关法术与备注': '相关法术&备注'
      }, '相关法术&备注'),
      tags: '特征', description: null, body: '效果', multiline: { '其他条件': true },
      missing: [['释放难度', '未识别到释放难度（兼容原文的「施法难度 / 施放难度」）。'], ['效果', '未识别到效果正文，请确认粘贴的内容。']]
    },
    yineng: {
      labels: withSkillNotes({ '特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征', '学习条件': '学习条件', '学派': '学派', '被动效果': '被动效果', '被动': '被动效果', '主动效果': '主动效果', '主动': '主动效果', '效果': '主动效果' }, 'ps'),
      tags: '特征', description: null, body: '主动效果', multiline: { '学习条件': true }, school: '学派',
      missing: [['主动效果', '未识别到主动效果，请确认粘贴的内容。']]
    },
    miqi: {
      labels: withSkillNotes({ '品质': '品质', '特征': '特征', '技能特征': '特征', '标签': '特征', '词条': '特征', '来源': '来源', '铸造魂力': '铸造魂力', '消耗': '消耗', '冷却': '冷却', '效果': '效果' }, 'ps'),
      derived: { '铸造生命': { key: '铸造魂力', prefix: '生命：' } },
      tags: '特征', description: null, body: '效果', multiline: {},
      missing: [['效果', '未识别到效果正文，请确认粘贴的内容。']]
    }
  };
  var S_LEVEL_RE = /^(?:lv|Lv|LV)\s*\d+(?:\.\d+)?$/;
  var S_SCHOOL_RE = /^[「『【〖\[][^」』】〗\]]{1,12}灵术[」』】〗\]]$/;
  var S_NUMBERED_RE = /^效果\s*\d+\s*[:：]/;
  var S_NAME_RE = /^[【〖\[《][^：:】〗\]》]{1,40}[】〗\]》]$/;
  var S_SHORT_LABEL_RE = /^[\u4e00-\u9fa5A-Za-z]{2,6}\s*[：:]/;
  var S_BODY_ROLES = { effect: true, notes: true, description: true };

  function sCleanLine(line) {
    return String(line === null || line === undefined ? '' : line).replace(/\r/g, '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '');
  }

  function sBareLabel(label) {
    return String(label || '').replace(/^[\s\u3000]+|[\s\u3000]+$/g, '')
      .replace(/^[〖【\[〔（(「『]+/, '').replace(/[〗】\]〕）)」』]+$/, '').trim();
  }

  function sStripOuterBrackets(text) {
    var value = sCleanLine(text);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']'], ['《', '》']];
    var changed = true;
    while (changed) {
      changed = false;
      for (var i = 0; i < pairs.length; i += 1) {
        var open = pairs[i][0];
        var close = pairs[i][1];
        if (value.length > 2 && value.charAt(0) === open && value.charAt(value.length - 1) === close) {
          value = value.slice(1, -1).trim();
          changed = true;
        }
      }
    }
    return value;
  }

  function sLookupLabel(config, label) {
    if (config.labels[label]) return { key: config.labels[label], prefix: '' };
    var derived = config.derived && config.derived[label];
    if (derived) return { key: derived.key, prefix: derived.prefix || '' };
    return null;
  }

  function sParseFieldLine(line, config, roleOf) {
    var textLine = sCleanLine(line);
    if (!textLine) return null;
    if (config.levelLine && S_LEVEL_RE.test(textLine)) return { key: config.levelLine, rest: textLine };
    if (config.school && S_SCHOOL_RE.test(textLine)) return { key: config.school, rest: textLine.replace(/^[「『【〖\[]|[」』】〗\]]$/g, '').trim() };
    if (config.numbered && S_NUMBERED_RE.test(textLine)) return { key: config.numbered, rest: textLine, verbatim: true };
    var bracketed = textLine.match(/^[〖【\[〔（(「『]([^〗】\]〕）)」』]+)[〗】\]〕）)」』]\s*[:：]?\s*([\s\S]*)$/);
    if (bracketed) {
      var inner = bracketed[1].trim();
      var outer = sCleanLine(bracketed[2] || '');
      var pair = inner.match(/^([^：:]{1,18}?)\s*[:：]\s*([\s\S]*)$/);
      if (pair) {
        var hit = sLookupLabel(config, sBareLabel(pair[1]));
        if (hit) {
          var rest = pair[2].trim();
          if (outer) rest = rest ? rest + '\n' + outer : outer;
          return { key: hit.key, rest: hit.prefix + rest };
        }
      } else {
        var hit2 = sLookupLabel(config, sBareLabel(inner));
        if (hit2) return { key: hit2.key, rest: hit2.prefix + outer };
      }
      return null;
    }
    var plain = textLine.match(/^([^：:]{1,18}?)\s*[:：]\s*([\s\S]*)$/);
    if (plain) {
      var hit3 = sLookupLabel(config, sBareLabel(plain[1]));
      if (hit3) return { key: hit3.key, rest: hit3.prefix + sCleanLine(plain[2] || '') };
      return null;
    }
    var standalone = sBareLabel(textLine);
    var hit4 = sLookupLabel(config, standalone);
    if (hit4 && S_BODY_ROLES[roleOf[hit4.key]]) return { key: hit4.key, rest: hit4.prefix };
    return null;
  }

  function sIsFieldLine(line, config, roleOf) {
    return Boolean(line) && Boolean(sParseFieldLine(line, config, roleOf));
  }

  function sStripTagParens(value) {
    return String(value || '').replace(/(?:（[^（）]{1,12}）|\([^()]{1,12}\))/g, '');
  }

  function sUnwrapOuterTagParens(value) {
    var textVal = sCleanLine(value).replace(/[。．.]\s*$/, '');
    if (textVal.length > 2 && ((textVal.charAt(0) === '（' && textVal.charAt(textVal.length - 1) === '）') || (textVal.charAt(0) === '(' && textVal.charAt(textVal.length - 1) === ')'))) {
      var inner = textVal.slice(1, -1).trim();
      if (/[、,，;；·\s]/.test(inner)) return inner;
    }
    return textVal;
  }

  function sLooksLikeTagLine(line) {
    var value = sUnwrapOuterTagParens(line);
    if (!value || value.length > 60) return false;
    var stripped = sStripTagParens(value);
    if (!stripped || /[：:。！？!?；;]/.test(stripped)) return false;
    var hasDelim = /[、,，·]/.test(value);
    var parts = (hasDelim ? value.split(/[、,，·]+/) : value.split(/\s+/)).map(function (part) { return part.trim(); }).filter(Boolean);
    if (parts.length < 2) return false;
    var maxCore = hasDelim && /[、·]/.test(value) ? 10 : 8;
    return parts.every(function (part) {
      var core = sStripTagParens(part).trim();
      return core.length >= 1 && core.length <= maxCore && part.length <= 16;
    });
  }

  function sIsShortTagLine(line) {
    var value = sCleanLine(line).replace(/[。．.]\s*$/, '');
    var stripped = sStripTagParens(value).trim();
    return Boolean(stripped) && stripped.length <= 10 && value.length <= 16 && !/[。！？!?；;：:、,，]/.test(stripped);
  }

  function sNormalizeTagLines(lines) {
    var tags = [];
    lines.forEach(function (line) {
      var textVal = sUnwrapOuterTagParens(line);
      var splitter = /[、,，;；·]/.test(textVal) ? /[、,，;；·]+/ : /\s+/;
      textVal.split(splitter).forEach(function (part) {
        var tag = part.trim();
        if (tag && tags.indexOf(tag) < 0) tags.push(tag);
      });
    });
    return tags.join('、');
  }

  function sClassifyPreamble(pre) {
    var out = { name: '', tagLines: [], rest: [] };
    if (!pre.length) return out;
    var first = pre[0];
    var bracketed = S_NAME_RE.test(first) && first.length <= 60;
    var plainName = !/[、,，]/.test(first) && !/[。！？!?]/.test(first) && first.length <= 80;
    if (bracketed || (plainName && (pre.length >= 2 || first.length <= 24))) out.name = sStripOuterBrackets(first);
    var tail = out.name ? pre.slice(1) : pre;
    for (var i = 0; i < tail.length; i += 1) {
      var line = tail[i];
      var isTag = i === 0 ? (sLooksLikeTagLine(line) || sIsShortTagLine(line)) : sLooksLikeTagLine(line);
      if (isTag) out.tagLines.push(line); else out.rest.push(line);
    }
    return out;
  }

  function sFindSecondSkillStart(lines, from, config, roleOf) {
    for (var i = Math.max(1, from); i < lines.length; i += 1) {
      if (!S_NAME_RE.test(lines[i]) || sIsFieldLine(lines[i], config, roleOf)) continue;
      var seen = 0;
      for (var k = i + 1; k < lines.length && seen < 3; k += 1) {
        if (!lines[k]) continue;
        seen += 1;
        if (sIsFieldLine(lines[k], config, roleOf)) return i;
      }
    }
    return -1;
  }

  function splitSkillTags(value) {
    var seen = [];
    String(value || '').split(/[,，、;；\s]+/).forEach(function (part) {
      var tag = part.trim();
      if (tag && seen.indexOf(tag) < 0) seen.push(tag);
    });
    return seen;
  }

  function detectSkillProfession(raw) {
    var textValue = String(raw === null || raw === undefined ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var lines = textValue.split('\n').map(sCleanLine).filter(Boolean);
    var scores = { wuzhe: 0, keji: 0, qiyue: 0, mofa: 0, yineng: 0, miqi: 0 };
    var reasons = [];
    function has(re) { return lines.some(function (line) { return re.test(line); }); }
    if (has(/^铸造魂力\s*[:：]/)) { scores.miqi += 3; reasons.push('铸造魂力'); }
    if (has(/^品质\s*[:：]/) && has(/^(?:来源|冷却|消耗)\s*[:：]/)) { scores.miqi += 2; reasons.push('品质与来源/冷却/消耗'); }
    if (has(/^[〖【\[]?(?:自身需求|设备需求)[〗】\]]?\s*[:：]/)) { scores.keji += 3; reasons.push('自身需求/设备需求'); }
    if (has(S_LEVEL_RE)) { scores.keji += 1; reasons.push('lv 等级行'); }
    if (has(/^代偿\s*[:：]/) && has(/^约束\s*[:：]/)) { scores.qiyue += 3; reasons.push('代偿与约束'); }
    else if (has(/^代偿\s*[:：]/)) { scores.qiyue += 1; reasons.push('代偿'); }
    if (has(/^(?:施法时间|施法距离|释放难度|施法难度|施放难度|持续时间|前提条件|其他条件)\s*[:：]/)) { scores.mofa += 3; reasons.push('施法参数'); }
    if (has(S_SCHOOL_RE) || has(/^学派\s*[:：]/)) { scores.yineng += 3; reasons.push('学派'); }
    if (has(/^(?:学习条件|需求)\s*[:：]/)) { scores.wuzhe += 1; scores.yineng += 1; reasons.push('学习条件'); }
    if (has(/^(?:被动效果|主动效果)\s*[:：]/)) { scores.wuzhe += 1; scores.yineng += 1; reasons.push('被动/主动效果'); }
    if (has(S_NUMBERED_RE)) { scores.wuzhe += 1; reasons.push('效果N'); }
    if (has(/^效果\s*[:：]/)) { scores.wuzhe += 1; reasons.push('效果'); }
    var order = ['wuzhe', 'keji', 'qiyue', 'mofa', 'yineng', 'miqi'];
    var best = '';
    var bestScore = 0;
    order.forEach(function (code) {
      if (scores[code] > bestScore) { bestScore = scores[code]; best = code; }
    });
    return { code: best, score: bestScore, reasons: reasons };
  }

  function parseSkillTextClient(raw, code) {
    var source = String(raw === null || raw === undefined ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var profession = SKILL_PROFESSION_MAP[code];
    var config = SKILL_PARSE_CONFIG[code];
    var fields = {};
    var warnings = [];
    if (!profession || !config) {
      warnings.push('未知的技能职业，无法解析。');
      return { professionCode: code || '', name: '', nameRaw: '', fields: fields, tags: [], effect: '', notes: '', warnings: warnings, raw: source };
    }
    profession.fields.forEach(function (field) { fields[field.key] = ''; });
    var roleOf = {};
    profession.fields.forEach(function (field) { roleOf[field.key] = field.role; });
    function has(key) { return Object.prototype.hasOwnProperty.call(fields, key); }
    var filteredLabels = {};
    Object.keys(config.labels).forEach(function (label) {
      if (has(config.labels[label])) filteredLabels[label] = config.labels[label];
    });
    config = {
      labels: filteredLabels, derived: config.derived || {}, tags: config.tags || null,
      description: config.description || null, body: config.body || '', multiline: config.multiline || {},
      numbered: config.numbered || null, levelLine: config.levelLine || null, school: config.school || null,
      missing: config.missing || []
    };
    var bodyKey = has(config.body) ? config.body : (profession.fields.filter(function (f) { return f.role === 'effect'; })[0] || profession.fields[profession.fields.length - 1]).key;
    var restKey = config.description && has(config.description) ? config.description : bodyKey;
    var tagsKey = config.tags && has(config.tags) ? config.tags : null;
    var lines = source.split('\n').map(sCleanLine);
    while (lines.length && !lines[0]) lines.shift();
    while (lines.length && !lines[lines.length - 1]) lines.pop();
    if (!lines.length) {
      warnings.push(code === 'mofa' ? '请先粘贴法术原文。' : '请先粘贴技能原文。');
      return { professionCode: code, name: '', nameRaw: '', fields: fields, tags: [], effect: '', notes: '', warnings: warnings, raw: source };
    }
    var originalFirstLine = lines[0] || '';
    var firstLabel = -1;
    for (var i = S_NAME_RE.test(lines[0]) ? 1 : 0; i < lines.length; i += 1) {
      if (lines[i] && sIsFieldLine(lines[i], config, roleOf)) { firstLabel = i; break; }
    }
    var secondAt = sFindSecondSkillStart(lines, firstLabel >= 0 ? firstLabel + 1 : 1, config, roleOf);
    if (secondAt >= 0) lines = lines.slice(0, secondAt);
    var buffers = {};
    profession.fields.forEach(function (field) { buffers[field.key] = []; });
    var unknownLabels = 0;
    var preEnd = firstLabel >= 0 ? firstLabel : lines.length;
    var parts = sClassifyPreamble(lines.slice(0, preEnd).filter(Boolean));
    if (parts.tagLines.length) {
      var tagText = sNormalizeTagLines(parts.tagLines);
      if (tagsKey) buffers[tagsKey].push(tagText); else buffers[restKey].push(parts.tagLines.join('\n'));
    }
    parts.rest.forEach(function (line) {
      if (S_SHORT_LABEL_RE.test(line)) unknownLabels += 1;
      buffers[restKey].push(line);
    });
    if (firstLabel >= 0) {
      var state = null;
      for (var j = firstLabel; j < lines.length; j += 1) {
        var line = lines[j];
        var heading = line ? sParseFieldLine(line, config, roleOf) : null;
        if (heading) {
          if (!has(heading.key)) { buffers[bodyKey].push(line); continue; }
          state = heading.key;
          if (heading.rest) buffers[state].push(heading.rest);
          continue;
        }
        if (!line) {
          if (state !== null && S_BODY_ROLES[roleOf[state]]) buffers[state].push('');
          continue;
        }
        var continues = state !== null && (S_BODY_ROLES[roleOf[state]] || config.multiline[state] === true);
        if (!continues) {
          if (S_SHORT_LABEL_RE.test(line)) unknownLabels += 1;
          state = bodyKey;
        }
        buffers[state].push(line);
      }
    }
    profession.fields.forEach(function (field) {
      var value = buffers[field.key].join('\n').replace(/\n{3,}/g, '\n\n').trim();
      if (field.role === 'tags' && value) value = sNormalizeTagLines(value.split('\n'));
      if (value) fields[field.key] = value;
    });
    if (!parts.name) warnings.push('未识别到技能名称，请手动填写。');
    if (tagsKey && !fields[tagsKey]) warnings.push('未识别到特征行，可手动补充；不填不影响添加。');
    (config.missing || []).forEach(function (pair) {
      if (!fields[pair[0]]) warnings.push(pair[1]);
    });
    if (unknownLabels) warnings.push('有 ' + unknownLabels + ' 行「标签：内容」未能归入任何栏目，已保留在正文里。');
    if (secondAt >= 0) warnings.push('检测到第 2 条技能原文的开头，只解析了第一条。');
    var tags = tagsKey ? splitSkillTags(fields[tagsKey]) : [];
    var effectParts = [];
    profession.fields.forEach(function (field) {
      if (field.role === 'effect' && fields[field.key]) {
        effectParts.push(field.label + '：\n' + fields[field.key]);
      }
    });
    var notesField = profession.fields.filter(function (field) { return field.role === 'notes'; })[0];
    var notes = notesField ? fields[notesField.key] || '' : '';
    return {
      professionCode: code, name: parts.name,
      nameRaw: parts.name ? originalFirstLine : '',
      fields: fields, tags: tags, effect: effectParts.join('\n\n'), notes: notes,
      warnings: warnings, raw: source
    };
  }

  function bindSkillParser(form) {
    var button = byId('skill-parse-btn');
    var rawInput = byId('skill-parse-raw');
    var status = byId('skill-parse-status');
    if (!button || !rawInput || !status || !form) return;
    button.addEventListener('click', function () {
      var raw = text(rawInput.value);
      if (!raw.trim()) {
        status.className = 'parse-status is-error';
        status.textContent = '请先粘贴技能原文。';
        rawInput.focus();
        return;
      }
      var currentCode = readField(form, 'professionCode').trim();
      if (!SKILL_PROFESSION_MAP[currentCode]) {
        var currentName = readField(form, 'profession').trim();
        var foundCode = '';
        SKILL_PROFESSIONS.forEach(function (p) { if (p.name === currentName) foundCode = p.code; });
        currentCode = foundCode || 'wuzhe';
      }
      var detected = detectSkillProfession(raw);
      var code = detected.code || currentCode;
      var parsed = parseSkillTextClient(raw, code);
      var profession = SKILL_PROFESSION_MAP[code];
      var fields = {};
      Object.keys(parsed.fields).forEach(function (key) { fields[key] = parsed.fields[key]; });
      if (parsed.nameRaw || parsed.name) fields['名称'] = parsed.nameRaw || parsed.name;
      fields['原始文本（复制用）'] = parsed.raw;
      function setValue(name, value) {
        var el = form.elements.namedItem(name);
        if (el) el.value = value;
      }
      if (parsed.name) {
        setValue('name', parsed.name);
        setValue('nameRaw', parsed.nameRaw || parsed.name);
      }
      setValue('profession', profession.name);
      setValue('professionCode', profession.code);
      setValue('tags', parsed.tags.join('、'));
      setValue('effect', parsed.effect);
      setValue('notes', parsed.notes);
      setValue('rawText', parsed.raw);
      setValue('fields', JSON.stringify(fields, null, 2));
      var filled = 0;
      ['name', 'profession', 'professionCode', 'tags', 'effect', 'notes', 'rawText'].forEach(function (name) {
        var el = form.elements.namedItem(name);
        if (el && text(el.value).trim()) filled += 1;
      });
      Object.keys(parsed.fields).forEach(function (key) {
        if (text(parsed.fields[key]).trim()) filled += 1;
      });
      var warnings = parsed.warnings.slice();
      if (!detected.code) warnings.push('未检测到明确职业特征，已沿用当前职业：' + profession.name + '。');
      status.className = 'parse-status ' + (parsed.name ? 'is-ok' : 'is-error');
      status.textContent = '已识别职业：' + profession.name + '（' + profession.code + '） · 已填入 ' + filled + ' 项字段。' + (warnings.length ? ' ' + warnings.join(' ') : '');
    });
  }

  var ITEM_SHEET_META = {
    consumables: { sheetName: '消耗品', sheetCode: 'consumables', kind: 'consumable', kindLabel: '消耗品' },
    armor: { sheetName: '装备-防具', sheetCode: 'armor', kind: 'equipment', kindLabel: '装备' },
    accessories: { sheetName: '装备-饰品', sheetCode: 'accessories', kind: 'equipment', kindLabel: '装备' },
    firearms: { sheetName: '装备-枪械', sheetCode: 'firearms', kind: 'equipment', kindLabel: '装备' },
    focuses: { sheetName: '装备-法器', sheetCode: 'focuses', kind: 'equipment', kindLabel: '装备' },
    weapon: { sheetName: '装备-武器', sheetCode: 'weapon', kind: 'equipment', kindLabel: '装备' },
    'spell-focus': { sheetName: '法术标志物', sheetCode: 'spell-focus', kind: 'spell-marker', kindLabel: '法术标志物' }
  };
  var ITEM_LABEL_ALIASES = {
    '名称': '名称', '品质': '品质', '类型': '类型', '物品类型': '类型', '售价': '售价', '价格': '售价',
    '简介': '简介', '效果': '效果', 'PS': 'PS', 'ps': 'PS', 'Ps': 'PS', '备注': 'PS',
    '备注 / PS': 'PS', '备注/PS': 'PS', '备注／PS': 'PS', '数量': '数量'
  };
  var ITEM_TYPE_TAG_RE = /法术标志物|标志物|法器|魔杖|法杖|饰品|素材制品|丹药|魔药|药水|枪械|枪炮|防具|武器|消耗品/;
  var ITEM_EFFECT_START_RE = /^(?:服用|饮用|食用|涂在|外用药|每次服用|穿戴|装备时|佩戴时|发射时|攻击时|投掷时|启动时|使用时|消耗|注射|激活|装入)/;
  var ITEM_EFFECT_INLINE_CUE_RE = /(?:服用后|服用时|每次服用|发射时|穿戴时|佩戴时|攻击时|投掷时|使用时|涂在)/;
  var ITEM_EFFECT_KEYWORD_RE = /[你]|[0-9０-９]+\s*点|恢复|造成|免疫|解除|失效|抵抗|减免|减伤|增幅|伤害|持续|命中|触发|转化为/;

  function iText(value) {
    return value === null || value === undefined ? '' : String(value).trim();
  }

  function iCleanLine(value) {
    return iText(value).replace(/\s+/g, ' ');
  }

  function iStripNameBrackets(value) {
    var name = iText(value);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']']];
    for (var i = 0; i < pairs.length; i += 1) {
      if (name.length >= 2 && name.charAt(0) === pairs[i][0] && name.charAt(name.length - 1) === pairs[i][1]) {
        return name.slice(1, -1).trim();
      }
    }
    return name;
  }

  function iUnwrapFieldBrackets(value) {
    var line = iText(value);
    var pairs = [['【', '】'], ['〖', '〗'], ['[', ']']];
    for (var i = 0; i < pairs.length; i += 1) {
      if (line.charAt(0) !== pairs[i][0]) continue;
      line = line.slice(1);
      if (line.charAt(line.length - 1) === pairs[i][1]) line = line.slice(0, -1);
      return line.trim();
    }
    return line;
  }

  function iSplitLabelLine(value) {
    var line = iUnwrapFieldBrackets(value);
    var match = /^([^:：]{1,16})[:：]([\s\S]*)$/.exec(line);
    if (!match) return null;
    var label = iCleanLine(match[1]);
    if (!label) return null;
    if (/[，。；;！？!?、,…()（）「」『』【】〖〗\[\]“”"]/.test(label)) return null;
    return { label: label, value: iText(match[2]) };
  }

  function iNormalizeLabel(label) {
    var clean = iCleanLine(label);
    if (!clean) return '';
    if (Object.prototype.hasOwnProperty.call(ITEM_LABEL_ALIASES, clean)) return ITEM_LABEL_ALIASES[clean];
    if (clean.toLowerCase() === 'ps') return 'PS';
    return clean;
  }

  function iStandaloneTag(line) {
    var match = /^[「『](.+)[」』]$/.exec(iText(line));
    return match ? iCleanLine(match[1]) : '';
  }

  function iStandaloneParen(line) {
    var match = /^[（(](.+)[）)]$/.exec(iText(line));
    return match ? iText(match[1]) : '';
  }

  function iQualityFromParen(content) {
    var clean = iCleanLine(content);
    if (!clean) return '';
    if (/品质$/.test(clean) && clean.length > 2) return clean.slice(0, -2).trim();
    if (clean.length <= 12) {
      if (/白色|白/.test(clean)) return clean;
      if (/绿色|绿/.test(clean)) return clean;
      if (/蓝色|蓝/.test(clean)) return clean;
      if (/紫色|紫/.test(clean)) return clean;
      if (/金橙色|金色|橙色|金|橙/.test(clean)) return clean;
      if (/红色|红/.test(clean)) return clean;
    }
    return '';
  }

  function iSplitImplicitEffect(lines) {
    var summary = [];
    var effect = [];
    var effectStarted = false;
    for (var i = 0; i < lines.length; i += 1) {
      var line = iText(lines[i]);
      if (!line) continue;
      if (effectStarted) { effect.push(line); continue; }
      if (/^[「『]/.test(line) || ITEM_EFFECT_START_RE.test(line)) {
        effectStarted = true;
        effect.push(line);
        continue;
      }
      var inlineCue = ITEM_EFFECT_INLINE_CUE_RE.exec(line);
      if (inlineCue && inlineCue.index > 0) {
        var prefix = line.slice(0, inlineCue.index).replace(/[，,。.；;：:、\s]+$/, '').trim();
        if (prefix) summary.push(prefix);
        effectStarted = true;
        effect.push(line.slice(inlineCue.index).trim());
        continue;
      }
      if (i > 0 && ITEM_EFFECT_KEYWORD_RE.test(line)) {
        effectStarted = true;
        effect.push(line);
        continue;
      }
      summary.push(line);
    }
    return { summary: summary, effect: effect };
  }

  function detectItemSheet(labels, typeText, whole) {
    var scores = { firearms: 0, armor: 0, weapon: 0, focuses: 0, accessories: 0, consumables: 0, 'spell-focus': 0 };
    function add(code, weight) { scores[code] += weight; }
    if (labels['装弹量']) add('firearms', 2);
    if (labels['射程']) add('firearms', 2);
    if (labels['基础命中率']) add('firearms', 2);
    if (labels['装备条件']) add('armor', 2);
    if (labels['弱点率']) add('armor', 2);
    if (labels['武器分类/词条']) add('weapon', 2);
    if (labels['武器分类']) add('weapon', 2);
    if (labels['容量']) add('consumables', 2);
    if (typeText) {
      if (/法术标志物|标志物/.test(typeText)) add('spell-focus', 3);
      if (/枪械|枪炮|火器/.test(typeText)) add('firearms', 3);
      if (/防具/.test(typeText)) add('armor', 3);
      if (/法器|魔杖|法杖/.test(typeText)) add('focuses', 3);
      if (/饰品|素材制品/.test(typeText)) add('accessories', 3);
      if (/丹药|魔药|药水|消耗品|药剂/.test(typeText)) add('consumables', 3);
      if (/武器/.test(typeText) && !/枪械|枪炮|火器|法器|魔杖|法杖/.test(typeText)) add('weapon', 3);
    }
    if (/法术标志物|标志物/.test(whole)) add('spell-focus', 1);
    if (/法器|魔杖|法杖/.test(whole)) add('focuses', 1);
    if (/饰品|素材制品/.test(whole)) add('accessories', 1);
    if (/丹药|魔药|药水/.test(whole)) add('consumables', 1);
    if (/枪械|枪炮|火器/.test(whole)) add('firearms', 1);
    if (/防具/.test(whole)) add('armor', 1);
    if (/武器/.test(whole) && !/法术标志物|标志物|法器|魔杖|法杖/.test(whole)) add('weapon', 1);
    var order = ['spell-focus', 'firearms', 'armor', 'weapon', 'focuses', 'accessories', 'consumables'];
    var bestCode = '';
    var bestScore = 0;
    for (var i = 0; i < order.length; i += 1) {
      if (scores[order[i]] > bestScore) {
        bestScore = scores[order[i]];
        bestCode = order[i];
      }
    }
    return bestCode;
  }

  function itemPriceObject(rawPrice, hints) {
    var raw = iText(rawPrice);
    if (!raw) raw = hints.length ? '非卖品' : '未标价';
    if (hints.length || /非卖品|不可交易/.test(raw)) {
      return { raw: raw, kind: 'non_monetary', status: 'non_monetary', amount: null, currency: null, per: null };
    }
    var match = /^\s*([0-9]+(?:\.[0-9]+)?)\s*(时空币|金币|银币|铜币)?\s*(?:[\/／]\s*(.+))?\s*$/.exec(raw);
    if (match) {
      return {
        raw: raw, kind: 'currency', status: /旧时代|旧价格/.test(raw) ? 'legacy_era' : 'current',
        amount: match[1], currency: match[2] || '时空币', per: match[3] ? match[3].trim() : null
      };
    }
    var loose = /([0-9]+(?:\.[0-9]+)?)\s*(时空币|金币|银币|铜币)/.exec(raw);
    if (loose) {
      return {
        raw: raw, kind: 'currency', status: /旧时代|旧价格/.test(raw) ? 'legacy_era' : 'current',
        amount: loose[1], currency: loose[2], per: null
      };
    }
    return { raw: raw, kind: 'non_monetary', status: 'non_monetary', amount: null, currency: null, per: null };
  }

  function parseItemTextClient(raw) {
    var source = String(raw === null || raw === undefined ? '' : raw).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var rawLines = source.split('\n');
    var lines = [];
    for (var n = 0; n < rawLines.length; n += 1) {
      var lineText = iText(rawLines[n]);
      if (lineText) lines.push(lineText);
    }
    var emptyResult = {
      name: '', nameRaw: '', sheetName: '', sheetCode: '', kind: '', kindLabel: '',
      quality: '', type: '', summary: '', effect: '', notes: '', rawText: source,
      price: itemPriceObject('', []), fields: {}, warnings: ['请先粘贴物品原文。']
    };
    if (!lines.length) return emptyResult;
    var firstRawLine = lines[0];
    var name = '';
    var startIndex = 0;
    var firstLabel = iSplitLabelLine(lines[0]);
    if (firstLabel && iNormalizeLabel(firstLabel.label) === '名称') name = firstLabel.value;
    else name = iStripNameBrackets(lines[0]);
    startIndex = 1;
    var prefillQuality = '';
    var prefillType = '';
    var nonMonetaryHints = [];
    var blocks = { quality: [], type: [], price: [], quantity: [], summary: [], effect: [], notes: [] };
    var customFields = [];
    var current = null;
    var hasSummary = false;
    var hasExplicitEffect = false;
    var strayLines = [];
    var labels = {};
    var typeParts = [];
    function appendToCurrent(value) {
      if (!current) { strayLines.push(value); return; }
      if (current.kind === 'core') blocks[current.key].push(value);
      else current.field.lines.push(value);
    }
    for (var i = startIndex; i < lines.length; i += 1) {
      var line = lines[i];
      var parenContent = iStandaloneParen(line);
      if (parenContent !== '') {
        if (/非卖品|不可交易/.test(parenContent)) {
          nonMonetaryHints.push(parenContent);
          current = null;
          continue;
        }
        var parenQuality = iQualityFromParen(parenContent);
        if (parenQuality) {
          if (!prefillQuality) prefillQuality = parenQuality;
          current = null;
          continue;
        }
        strayLines.push(line);
        current = null;
        continue;
      }
      var tagContent = iStandaloneTag(line);
      if (tagContent) {
        if (ITEM_TYPE_TAG_RE.test(tagContent)) {
          prefillType = tagContent;
          typeParts.push(tagContent);
          current = null;
        } else {
          appendToCurrent(line);
        }
        continue;
      }
      var labelParts = iSplitLabelLine(line);
      if (labelParts) {
        var canonical = iNormalizeLabel(labelParts.label);
        var value = labelParts.value;
        if (!canonical) { appendToCurrent(line); continue; }
        labels[canonical] = true;
        if (canonical === '名称') {
          if (value) name = value;
          current = null;
          continue;
        }
        if (canonical === '品质') {
          if (value) blocks.quality.push(value);
          current = { kind: 'core', key: 'quality' };
          continue;
        }
        if (canonical === '类型') {
          if (value) { blocks.type.push(value); typeParts.push(value); }
          current = { kind: 'core', key: 'type' };
          continue;
        }
        if (canonical === '售价') {
          if (value) blocks.price.push(value);
          current = { kind: 'core', key: 'price' };
          continue;
        }
        if (canonical === '数量') {
          if (value) blocks.quantity.push(value);
          current = { kind: 'core', key: 'quantity' };
          continue;
        }
        if (canonical === '简介') {
          if (value) blocks.summary.push(value);
          hasSummary = true;
          current = { kind: 'core', key: 'summary' };
          continue;
        }
        if (canonical === '效果') {
          if (value) blocks.effect.push(value);
          hasExplicitEffect = true;
          current = { kind: 'core', key: 'effect' };
          continue;
        }
        if (canonical === 'PS') {
          if (value) blocks.notes.push(value);
          current = { kind: 'core', key: 'notes' };
          continue;
        }
        var existingField = null;
        for (var f = 0; f < customFields.length; f += 1) {
          if (customFields[f].key === canonical) { existingField = customFields[f]; break; }
        }
        if (!existingField) {
          existingField = { key: canonical, lines: [] };
          customFields.push(existingField);
        }
        if (value) existingField.lines.push(value);
        current = { kind: 'field', field: existingField };
        continue;
      }
      appendToCurrent(line);
    }
    if (hasSummary && !hasExplicitEffect && blocks.summary.length) {
      var split = iSplitImplicitEffect(blocks.summary);
      blocks.summary = split.summary;
      if (split.effect.length) blocks.effect = split.effect;
    }
    var warnings = [];
    if (strayLines.length) {
      var targetKey = blocks.effect.length ? 'effect' : (blocks.summary.length ? 'summary' : 'effect');
      for (var s = 0; s < strayLines.length; s += 1) blocks[targetKey].push(strayLines[s]);
      warnings.push('有未能识别的正文，已暂归入「' + (targetKey === 'effect' ? '效果' : '简介') + '」栏，请核对。');
    }
    var quality = blocks.quality.length ? blocks.quality.join('\n') : prefillQuality;
    var type = blocks.type.length ? blocks.type.join('\n') : prefillType;
    var priceRaw = blocks.price.join('\n');
    var summary = blocks.summary.join('\n');
    var effect = blocks.effect.join('\n');
    var notes = blocks.notes.join('\n');
    var quantityRaw = blocks.quantity.join('\n');
    if (nonMonetaryHints.length && !notes) notes = nonMonetaryHints.join('\n');
    if (!name) warnings.push('未识别到物品名称，请手动填写。');
    var fields = {};
    if (firstRawLine) fields['名称'] = firstLabel && iNormalizeLabel(firstLabel.label) === '名称' ? firstLabel.value : firstRawLine;
    if (quality) fields['品质'] = quality;
    if (type) fields['类型'] = type;
    if (priceRaw) fields['售价'] = priceRaw;
    if (summary) fields['简介'] = summary;
    if (effect) fields['效果'] = effect;
    if (notes) fields['PS'] = notes;
    if (quantityRaw) fields['数量'] = quantityRaw;
    for (var cf = 0; cf < customFields.length; cf += 1) {
      var customValue = customFields[cf].lines.join('\n');
      if (customValue) fields[customFields[cf].key] = customValue;
    }
    fields['原始文本（复制用）'] = source;
    var sheetCode = detectItemSheet(labels, typeParts.join(' '), lines.join('\n'));
    var meta = ITEM_SHEET_META[sheetCode] || null;
    if (!meta) warnings.push('未识别到物品分类，已保留当前分类。');
    var price = itemPriceObject(priceRaw, nonMonetaryHints);
    return {
      name: name, nameRaw: firstRawLine || name,
      sheetName: meta ? meta.sheetName : '', sheetCode: meta ? meta.sheetCode : '',
      kind: meta ? meta.kind : '', kindLabel: meta ? meta.kindLabel : '',
      quality: quality, type: type, summary: summary, effect: effect, notes: notes, rawText: source,
      price: price, fields: fields, warnings: warnings,
      quantityRaw: quantityRaw
    };
  }

  function bindItemParser(form) {
    var button = byId('item-parse-btn');
    var rawInput = byId('item-parse-raw');
    var status = byId('item-parse-status');
    if (!button || !rawInput || !status || !form) return;
    button.addEventListener('click', function () {
      var raw = text(rawInput.value);
      if (!raw.trim()) {
        status.className = 'parse-status is-error';
        status.textContent = '请先粘贴物品原文。';
        rawInput.focus();
        return;
      }
      var parsed = parseItemTextClient(raw);
      function setValue(name, value) {
        var el = form.elements.namedItem(name);
        if (el) el.value = value;
      }
      if (parsed.name) {
        setValue('name', parsed.name);
        setValue('nameRaw', parsed.nameRaw || parsed.name);
      }
      if (parsed.sheetCode) {
        setValue('sheetName', parsed.sheetName);
        setValue('sheetCode', parsed.sheetCode);
        setValue('kind', parsed.kind);
        setValue('kindLabel', parsed.kindLabel);
      }
      setValue('quality', parsed.quality);
      setValue('type', parsed.type);
      setValue('summary', parsed.summary);
      setValue('effect', parsed.effect);
      setValue('notes', parsed.notes);
      setValue('rawText', parsed.rawText);
      setValue('price', JSON.stringify(parsed.price, null, 2));
      setValue('fields', JSON.stringify(parsed.fields, null, 2));
      var filled = 0;
      ['name', 'nameRaw', 'sheetName', 'sheetCode', 'kind', 'kindLabel', 'quality', 'type', 'summary', 'effect', 'notes', 'rawText', 'price', 'fields'].forEach(function (name) {
        var el = form.elements.namedItem(name);
        if (el && text(el.value).trim()) filled += 1;
      });
      status.className = 'parse-status ' + (parsed.name ? 'is-ok' : 'is-error');
      status.textContent = '已识别物品：' + (parsed.name || '未命名物品') + (parsed.sheetName ? '（' + parsed.sheetName + '）' : '') + ' · 已填入 ' + filled + ' 项字段。' + (parsed.warnings.length ? ' ' + parsed.warnings.join(' ') : '');
    });
  }

  function openSkillForm(row) {
    var editing = !!row;
    openModal(editing ? '编辑官方技能' : '新增官方技能', skillForm(row));
    bindModalCancel();
    var form = byId('modal-form');
    bindSkillParser(form);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      try {
        var name = readField(form, 'name').trim();
        var profession = readField(form, 'profession').trim();
        if (!name) throw new Error('请填写技能名称。');
        if (!profession) throw new Error('请填写职业名称。');
        var payload = {
          name: name,
          nameRaw: readField(form, 'nameRaw').trim() || name,
          profession: profession,
          professionCode: readField(form, 'professionCode').trim(),
          tags: splitTags(readField(form, 'tags')),
          effect: readField(form, 'effect'),
          notes: readField(form, 'notes'),
          rawText: readField(form, 'rawText'),
          fields: parseJsonObject(readField(form, 'fields'), 'fields'),
          source: parseJsonObject(readField(form, 'source'), 'source')
        };
        var submit = form.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        if (editing) {
          await api('/admin/skills/' + encodeURIComponent(row.id), { method: 'PUT', body: payload });
          setToast('技能已更新，版本哈希已重算。', 'ok');
        } else {
          var id = readField(form, 'id').trim();
          if (id) payload.id = id;
          await api('/admin/skills', { method: 'POST', body: payload });
          setToast('技能已创建，版本哈希已重算。', 'ok');
        }
        closeModal();
        await loadSkills();
      } catch (error) {
        setToast(error && error.message ? error.message : '保存失败', 'error');
        var btn = form.querySelector('button[type="submit"]');
        if (btn) btn.disabled = false;
      }
    });
  }

  function openItemForm(row) {
    var editing = !!row;
    openModal(editing ? '编辑官方物品' : '新增官方物品', itemForm(row));
    bindModalCancel();
    var form = byId('modal-form');
    bindItemParser(form);
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      try {
        var name = readField(form, 'name').trim();
        if (!name) throw new Error('请填写物品名称。');
        var payload = {
          name: name,
          nameRaw: readField(form, 'nameRaw').trim() || name,
          sheetName: readField(form, 'sheetName').trim(),
          sheetCode: readField(form, 'sheetCode').trim(),
          kind: readField(form, 'kind').trim(),
          kindLabel: readField(form, 'kindLabel').trim(),
          quality: readField(form, 'quality').trim(),
          type: readField(form, 'type').trim(),
          summary: readField(form, 'summary'),
          effect: readField(form, 'effect'),
          notes: readField(form, 'notes'),
          rawText: readField(form, 'rawText'),
          price: parseJsonObject(readField(form, 'price'), 'price'),
          fields: parseJsonObject(readField(form, 'fields'), 'fields'),
          source: parseJsonObject(readField(form, 'source'), 'source')
        };
        var submit = form.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        if (editing) {
          await api('/admin/items/' + encodeURIComponent(row.id), { method: 'PUT', body: payload });
          setToast('物品已更新，版本哈希已重算。', 'ok');
        } else {
          var id = readField(form, 'id').trim();
          if (id) payload.id = id;
          await api('/admin/items', { method: 'POST', body: payload });
          setToast('物品已创建，版本哈希已重算。', 'ok');
        }
        closeModal();
        await loadItems();
      } catch (error) {
        setToast(error && error.message ? error.message : '保存失败', 'error');
        var btn = form.querySelector('button[type="submit"]');
        if (btn) btn.disabled = false;
      }
    });
  }

  function openImportForm(kind) {
    var isSkills = kind === 'skills';
    var title = isSkills ? '导入官方技能 JSON 快照' : '导入官方物品 JSON 快照';
    var html = '<form id="modal-form">' +
      '<p class="muted">请选择或粘贴完整的' + (isSkills ? '技能' : '物品') + '快照 JSON。导入会整体替换当前官方库，并自动重算版本哈希（最大 4 MB）。</p>' +
      '<label class="field" style="margin-top:12px"><span>选择本地 JSON 文件</span><input class="input" id="import-file" type="file" accept=".json,application/json"></label>' +
      '<label class="field" style="margin-top:10px"><span>快照 JSON 内容</span><textarea class="input import-paste" id="import-json" name="json" spellcheck="false" placeholder="在此粘贴快照 JSON，或先选择文件自动填入"></textarea></label>' +
      '<div class="modal-actions"><button class="btn" type="button" id="modal-cancel">取消</button><button class="btn primary" type="submit">开始导入</button></div></form>';
    openModal(title, html);
    bindModalCancel();
    var fileInput = byId('import-file');
    var textArea = byId('import-json');
    fileInput.addEventListener('change', function () {
      var file = fileInput.files && fileInput.files[0];
      if (!file) return;
      file.text().then(function (content) { textArea.value = content; setToast('已读取 ' + file.name, 'ok'); }).catch(function () { setToast('读取文件失败', 'error'); });
    });
    var form = byId('modal-form');
    form.addEventListener('submit', async function (event) {
      event.preventDefault();
      try {
        var raw = textArea.value.trim();
        if (!raw) throw new Error('请先选择文件或粘贴 JSON 内容。');
        var parsed;
        try { parsed = JSON.parse(raw); } catch (error) { throw new Error('不是合法 JSON：' + error.message); }
        var submit = form.querySelector('button[type="submit"]');
        if (submit) submit.disabled = true;
        setToast('正在导入…', '');
        var result = await api('/admin/' + (isSkills ? 'skills' : 'items') + '/import', { method: 'POST', body: parsed });
        var count = result && result.count !== undefined ? result.count : (result && result.itemCount !== undefined ? result.itemCount : 0);
        closeModal();
        setToast('已导入 ' + count + ' 条，版本哈希已更新。', 'ok');
        if (isSkills) await loadSkills(); else await loadItems();
      } catch (error) {
        setToast(error && error.message ? error.message : '导入失败', 'error');
        var btn = form.querySelector('button[type="submit"]');
        if (btn) btn.disabled = false;
      }
    });
  }

  async function exportCatalog(kind) {
    try {
      var snapshot = await api('/catalog/' + kind);
      var blob = new Blob([JSON.stringify(snapshot, null, 2) + '\n'], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = kind === 'skills' ? 'official-skills.snapshot.json' : 'official-items.snapshot.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 1200);
      setToast('已导出最新快照。', 'ok');
    } catch (error) {
      setToast(error && error.message ? error.message : '导出失败', 'error');
    }
  }

  async function handleAction(action, id, button) {
    try {
      if (action === 'refresh') { await loadForTab(state.tab); return; }
      if (action === 'skill-new') { openSkillForm(null); return; }
      if (action === 'skill-import') { openImportForm('skills'); return; }
      if (action === 'skill-export') { await exportCatalog('skills'); return; }
      if (action === 'skill-edit') {
        var skill = state.skills.items.find(function (row) { return row.id === id; });
        if (skill) openSkillForm(skill);
        return;
      }
      if (action === 'skill-delete') {
        if (!window.confirm('确定永久删除这条官方技能？该操作不可撤销。')) return;
        await api('/admin/skills/' + encodeURIComponent(id), { method: 'DELETE' });
        setToast('技能已删除，版本哈希已重算。', 'ok');
        await loadSkills();
        return;
      }
      if (action === 'item-new') { openItemForm(null); return; }
      if (action === 'item-import') { openImportForm('items'); return; }
      if (action === 'item-export') { await exportCatalog('items'); return; }
      if (action === 'item-edit') {
        var item = state.items.items.find(function (row) { return row.id === id; });
        if (item) openItemForm(item);
        return;
      }
      if (action === 'item-delete') {
        if (!window.confirm('确定永久删除这条官方物品？该操作不可撤销。')) return;
        await api('/admin/items/' + encodeURIComponent(id), { method: 'DELETE' });
        setToast('物品已删除，版本哈希已重算。', 'ok');
        await loadItems();
        return;
      }
      if (action === 'workshop-hide' || action === 'workshop-restore') {
        await api('/admin/workshop/' + encodeURIComponent(id), { method: 'PATCH', body: { status: action === 'workshop-hide' ? 'hidden' : 'published' } });
        setToast(action === 'workshop-hide' ? '作品已隐藏。' : '作品已恢复发布。', 'ok');
        await loadWorkshop();
        return;
      }
      if (action === 'workshop-promote') {
        if (!window.confirm('确定将这件作品收录进官方库？收录后会新增一条官方条目并重算版本哈希。')) return;
        var promoted = await api('/admin/workshop/' + encodeURIComponent(id) + '/promote', { method: 'POST', body: {} });
        setToast('已收录为官方条目：' + text(promoted.officialId || ''), 'ok');
        await loadWorkshop();
        return;
      }
      if (action === 'workshop-delete') {
        if (!window.confirm('确定永久删除这件工坊作品？该操作不可撤销。')) return;
        await api('/admin/workshop/' + encodeURIComponent(id), { method: 'DELETE' });
        setToast('工坊作品已永久删除。', 'ok');
        await loadWorkshop();
        return;
      }
      if (action === 'share-delete') {
        if (!window.confirm('确定删除分享卡 ' + id + '？删除后原链接与短码会立即失效。')) return;
        await api('/admin/shares/' + encodeURIComponent(id), { method: 'DELETE' });
        setToast('分享卡已删除。', 'ok');
        await loadShares();
        return;
      }
      if (action === 'party-delete') {
        if (!window.confirm('确定强制解散小队 ' + id + '？成员关系会一并清理，但不会删除任何角色卡。')) return;
        await api('/admin/parties/' + encodeURIComponent(id), { method: 'DELETE' });
        setToast('小队已解散，角色卡未受影响。', 'ok');
        await loadParties();
        return;
      }
      if (action === 'user-reset') {
        if (!window.confirm('确定重置该用户密码？系统会生成一个新的临时密码。')) return;
        var result = await api('/admin/users/' + encodeURIComponent(id), { method: 'PATCH', body: { resetPassword: true } });
        var temp = result.temporaryPassword || '';
        openModal('临时新密码', '<p class="muted">请将下面的临时密码告知用户，并提醒对方登录后尽快修改为自己的密码。</p><div class="temp-pass"><code id="temp-pass">' + esc(temp) + '</code></div><div class="modal-actions"><button class="btn primary" type="button" id="temp-copy">复制临时密码</button><button class="btn" type="button" id="modal-cancel">关闭</button></div>');
        bindModalCancel();
        byId('temp-copy').addEventListener('click', function () {
          copyText(temp).then(function () { setToast('临时密码已复制。', 'ok'); }).catch(function (error) { setToast(error.message || '复制失败', 'error'); });
        });
        await loadUsers();
        return;
      }
      if (action === 'user-toggle') {
        var nextDisabled = button.getAttribute('data-next') === '1';
        if (!window.confirm(nextDisabled ? '确定禁用该账号？禁用后该账号无法登录，现有登录也会失效。' : '确定重新启用该账号？')) return;
        await api('/admin/users/' + encodeURIComponent(id), { method: 'PATCH', body: { disabled: nextDisabled } });
        setToast(nextDisabled ? '账号已禁用。' : '账号已启用。', 'ok');
        await loadUsers();
        return;
      }
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) {
        if (error.status === 401) { showLogin('管理员登录已失效，请重新登录。'); return; }
      }
      setToast(error && error.message ? error.message : '操作失败', 'error');
    }
  }

  function bindEvents() {
    byId('login-form').addEventListener('submit', async function (event) {
      event.preventDefault();
      var input = byId('admin-password');
      var errorEl = byId('login-error');
      var password = input.value;
      if (!password) { errorEl.textContent = '请输入管理员口令。'; input.focus(); return; }
      errorEl.textContent = '';
      var submit = event.currentTarget.querySelector('button[type="submit"]');
      if (submit) submit.disabled = true;
      try {
        await api('/admin/login', { method: 'POST', body: { password: password } });
        input.value = '';
        showApp();
      } catch (error) {
        errorEl.textContent = error && error.message ? error.message : '登录失败';
      } finally {
        if (submit) submit.disabled = false;
      }
    });

    byId('logout-button').addEventListener('click', async function () {
      try { await api('/admin/logout', { method: 'POST', body: {} }); } catch (error) { /* ignore */ }
      showLogin('已退出登录。');
    });

    byId('tabs').addEventListener('click', function (event) {
      var button = event.target.closest('button[data-tab]');
      if (!button) return;
      var tab = button.getAttribute('data-tab');
      setActiveTab(tab);
      loadTab(tab);
    });

    document.addEventListener('click', function (event) {
      var button = event.target.closest('button[data-action]');
      if (!button || button.disabled) return;
      handleAction(button.getAttribute('data-action'), button.getAttribute('data-id'), button);
    });

    byId('modal-close').addEventListener('click', closeModal);
    byId('modal-backdrop').addEventListener('click', function (event) { if (event.target === byId('modal-backdrop')) closeModal(); });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape' && !byId('modal-backdrop').hidden) closeModal(); });

    byId('skill-filter-form').addEventListener('submit', function (event) {
      event.preventDefault();
      state.skills.q = byId('skill-q').value.trim();
      state.skills.profession = byId('skill-profession').value;
      loadTab('skills');
    });
    byId('item-filter-form').addEventListener('submit', function (event) {
      event.preventDefault();
      state.items.q = byId('item-q').value.trim();
      state.items.sheet = byId('item-sheet').value;
      loadTab('items');
    });
    byId('workshop-filter-form').addEventListener('submit', function (event) {
      event.preventDefault();
      state.workshop.q = byId('workshop-q').value.trim();
      state.workshop.kind = byId('workshop-kind').value;
      loadTab('workshop');
    });
  }

  async function boot() {
    bindEvents();
    try {
      await api('/admin/me');
      showApp();
    } catch (error) {
      if (error && (error.status === 401 || error.status === 403)) showLogin('');
      else showLogin('无法连接管理服务：' + (error && error.message ? error.message : '未知错误'));
    }
  }

  boot();
})();
</script>
</body>
</html>`;
}
