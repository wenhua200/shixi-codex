# 时隙卡册本地后端 (`server/`)

《时隙卡册》本地 Node.js 后端，基于 Node 22+/24+ 内置 `node:sqlite` 持久化数据，零外部 npm 运行时依赖，同时供浏览器本地版、Windows 桌面客户端和 Android 离线运行层（通过 `sql.js` 复用同一套路由与规则模块）使用。

---

## 启动与环境变量

```bash
# 直接启动（默认监听 http://127.0.0.1:8787）
node server/src/server.mjs
```

常用环境变量：

| 变量 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `SHIXI_HOST` | `127.0.0.1` | 监听地址（默认仅本机可访问） |
| `SHIXI_PORT` | `8787` | 监听端口 |
| `SHIXI_DB_PATH` | `server/data/shixi.db` | SQLite 数据库文件路径 |
| `SHIXI_INDEX_HTML` | `index.html` | 托管的前端单文件 HTML 路径 |
| `SHIXI_ADMIN_TOKEN` | 空 | 本地管理同步令牌（留空则关闭本地管理同步路由） |

---

## 核心 API 概览（`/api/v1`）

- **健康检查**：`GET /api/v1/health`
- **角色管理**：
  - `GET /api/v1/characters`、`POST /api/v1/characters`
  - `GET /api/v1/characters/:id`、`PUT /api/v1/characters/:id`（带 `baseRevision` 乐观锁）、`DELETE /api/v1/characters/:id`
  - `POST /api/v1/characters/:id/clone`、`GET /api/v1/characters/:id/derived`
  - `POST /api/v1/characters/:id/skills/official`、`DELETE /api/v1/characters/:id/skills/:skillId`
  - `POST /api/v1/characters/:id/items/official`
- **立绘与头像**：
  - `GET /api/v1/characters/:id/images`、`POST /api/v1/characters/:id/images`
  - `GET /api/v1/characters/:id/images/:imageId`、`DELETE /api/v1/characters/:id/images/:imageId`
  - `GET /api/v1/characters/:id/avatar`、`PUT /api/v1/characters/:id/avatar`
- **官方目录与云端同步**：
  - `GET /api/v1/official-skills`、`GET /api/v1/official-skills/:id`
  - `GET /api/v1/official-items`、`GET /api/v1/official-items/:id`
  - `POST /api/v1/official-catalog/apply`（接收云端拉取的官方技能/物品快照并写入本地 SQLite）

---

## 目录结构

```text
server/
├─ src/
│  ├─ server.mjs            HTTP 服务入口与静态托管
│  ├─ app.mjs               REST API 路由、CSP 响应头与错误处理
│  ├─ store.mjs             SQLite 建表、乐观锁与官方目录/图片仓储
│  ├─ character-model.mjs   角色数据规范化模型
│  ├─ rules.mjs             升级成长、里程碑、告别平凡、明劲/修行与派生计算
│  ├─ skill-schema.mjs      六职业技能栏目定义加载
│  ├─ skill-mechanics.mjs   职业装配上限、技能代价解析与结算
│  ├─ magic-kit.mjs         法术基盘与标志物工具
│  ├─ errors.mjs            统一 API 错误类型
│  └─ cli.mjs               轻量命令行工具
├─ sdk/shixi-client.mjs     Node HTTP SDK 客户端
├─ data/                    内置官方技能/物品初始快照（shixi.db 已在 .gitignore 忽略）
└─ test/                    全量自动化测试套件
```

---

## 运行测试

```bash
cd server
npm test
```

所有测试均在隔离临时目录中运行，不会触碰 `server/data/shixi.db`。
