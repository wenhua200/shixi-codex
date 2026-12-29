# 时隙卡册（Shixi Codex）

《全时空领域》TRPG 独立角色卡兼跑团辅助工具，支持 **浏览器本地版**、**Windows 桌面安装包** 与 **Android APK**，并接入 Cloudflare Workers + D1 云端服务（官方库同步、玩家创意工坊、云端角色一览与跑团小队 GM 视图）。

---

## 核心特性

- **完整规则自动化**：基础属性与升级自动成长、里程碑【属性提升】、Lv.5【告别平凡】超凡 D100 标识、武者【明劲】/【气】与异能者【修行】、动态公式计算与技能属性加成自动识别。
- **结构化技能与行囊**：六职业独立技能栏目与原文解析、魔法师法术基盘与标志物工坊、行囊按模板分栏/自定义格式/原文解析、职业核心装备双向同步。
- **角色立绘与头像**：多图外貌立绘库、拖拽缩放圆形头像裁剪、全站同步显示，支持轻量/带图备份导出与旧版 1.3.0 Excel 角色卡（`.xlsx`）直接导入（非标准项自动丢弃并弹窗提醒）。
- **云端协作（断网照常离线可用）**：
  - 官方技能库 / 官方物品库一键云端同步；
  - 简单邮箱 + 密码云端账号，手机与电脑跨端管理作品；
  - **创意工坊**：发布与一键导入自制技能、物品与自定义物品格式模板；
  - **角色一览 & 跑团小队**：全部云端角色只读浏览（仅上传者可改）、网页只读卡分享、GM 视角小队并排面板。

---

## 下载安装包

直接前往右侧 **Releases** 页面下载最新版的 Windows 安装包（`.exe`）或 Android 签名安装包（`.apk`），覆盖安装不会丢失本地角色数据。

---

## 本地开发与运行

环境要求：**Node.js 22.18+ / 24+**（零外部数据库依赖，内置 `node:sqlite`）。

```bash
# 1. 启动本地后端（默认 http://127.0.0.1:8787）
node server/src/server.mjs
# Windows 也可直接双击根目录：启动后端.cmd

# 2. 修改前端源码（src/）或界面文案（src/copy/*.md）后重建单文件前端 index.html
cd src && node build.mjs > ../index.html && cd ..

# 3. 运行全量测试
cd server && npm test
node --test cloud/test/worker.test.mjs
```

---

## 目录结构

```text
├─ src/                 前端源码（模板、样式、规则与公式工具、云端客户端、XLSX 导入）
│  └─ copy/             按页面拆分的界面文案定稿（*.md）
├─ server/              本地 Node 后端（SQLite 持久化、REST API、自动化测试）
├─ cloud/               Cloudflare Workers + D1 云端服务（官方库、工坊、角色一览、小队、/admin 后台）
├─ packaging/           Windows（Electron）与 Android（Capacitor）打包脚本与原生壳
├─ index.html           已构建的单文件前端产物
└─ 使用说明.md           详细功能与规则使用文档
```

---

## 欢迎提 Issue / PR

1. Fork 本仓库并创建新分支（`git checkout -b feat/your-idea`）。
2. 修改代码后请重建 `index.html`（如改动 `src/`）并确认测试通过（`cd server && npm test`）。
3. 提交 Pull Request 并简要说明改动内容与验证方式即可。
4. 涉及文案调整可直接编辑 `src/copy/` 下对应页面的 `.md` 文件。
