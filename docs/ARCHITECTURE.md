# Architecture

## 目标

- 手机横屏、本机优先、可离线启动的 AI TRPG 叙事引擎。
- 规则/时间/物品/状态/因果由程序结算；AI 只负责叙事与对白；角色拥有持续记忆、日程与主动消息能力。
- 不依赖服务器端账号/数据库；模型 Key 与用户内容留在浏览器。

## 模块地图

| 路径 | 职责 |
| --- | --- |
| `apps/mobile/` | 独立移动版 PWA：`boot.js`（fetch 接管、SW、缓存进度、更新）、`app.js`（标题/设置/导入/开局/资源管理）、`game.js`（HUD、立绘舞台、阅读器、行动、终端/背包/地图/图鉴/商店/存档）、`landing.*`（发布页）、`install-guide*`、`shop.js`、`music.js`、`terminal.js`、`manage.js` 等 |
| `apps/web/offline/` | 浏览器内 `/api/*`：`offline-api.js` / `offline-ai.js` / `offline-interpreter.js` / `offline-narration.js` / `offline-terminal.js` / `offline-assets.js` / `offline-store.js` / `offline-codex.js` / `offline-content.js` |
| `apps/web/features/` | 移动端复用的视觉资产解析、场景/温度/特效、角色图鉴、终端 iframe（terminal-demo）等 |
| `packages/` | 规则与框架：`framework`（检定/时间/物品/状态/场景/行动/终端/商店）、`worldbook`、`importers`、`assets`、`model`、`author`、`reader`、`usage` 等 |
| `apps/importer/` | 导入工作台（iframe）：解析世界书/人物卡/素材包、约束/自洽/关系维度、预览与入库 |
| `tools/` | `build-mobile-next.mjs`（复制+压缩+SW/报告）、`package-mobile-next.mjs`、`server.mjs`（本地构建服务/API）、`mobile-media.py` |
| `assets/custom/visual-assets/scene-package/` + `content/custom/visual-assets/scene-package.json` | 默认场景包（WebP）与清单，供构建使用 |
| `apps/web/assets/` | 默认物品图标（构建时转 256 WebP）、通用剪影、动作图标、终端切片、Inter 字体 |

## 请求与数据流

1. 浏览器加载 `index.html` → `boot.js` 接管同源 `/api/*` 到 `offline-api`，注册 `/sw.js`，并拦截/记录离线缓存进度。
2. 首次使用：`app.js` 引导在设置里填模型 Key（本机保存）→ 导入工作台解析世界书/人物卡/素材 → 创建书架/角色/开场 → 进入 `game.js`。
3. 一次行动：程序根据行动卡/自由输入与规则结算（检定、时间、物品、状态、因果）→ 组装提示词（包含角色记忆、日程、场景、关系、约束）→ 浏览器直连模型服务商 → 叙事按“拍”返回并逐拍呈现；结果写入本机存档/图鉴/终端消息。
4. 角色主动消息：日程/时间推进时，终端可生成主动联系内容并标记未读；具体频率与触发由当前剧本、角色状态与模型决定。
5. 离线：SW 预缓存核心与资源（CORE 先激活，其余后台补齐）；应用/游戏/素材在本地 IndexedDB/localStorage；断网可进标题、续玩已有进度，AI 调用需联网。

## 构建管线（移动版）

`tools/build-mobile-next.mjs`：

1. 复制 `apps/mobile`、`apps/importer`、`packages`、`apps/web/offline`、所需 features、素材子集。
2. 从本地 `tools/server.mjs` 的 `/api/visual-assets`、`/api/asset-packs` 获取默认场景/立绘/物品包，压缩场景/立绘素材为 WebP。
3. 物品图标 512 PNG → 256 WebP，改写 manifest 与构建产物中的引用；终端只保留运行所需切片；默认只带 Inter 字体（中文用系统字体）。
4. 生成 `apps/web/offline/data/*` 空白快照、`precache-meta.json`、`sw.js`（CORE 先缓存、后台补齐、进度上报、升级安全导航）、`build-report.json`、`README-mobile.md`。
5. `tools/package-mobile-next.mjs` 生成 zip 与 SHA-256。

## 离线与更新

- SW 固定 `/sw.js`；CORE 安装后 `skipWaiting`/`clients.claim`，其余资源后台缓存并上报已缓存文件/字节/速率（进度条显示当前/总 MB 与速率）。
- 更新：新 SW 激活时仅对安全的发布页/标题页做一次带版本参数导航，避免旧缓存卡在旧发布页；游戏/设置不打断；更新提示允许在发布页显示。
- 缓存/存储键含版本前缀（`coal-e-mobile-next-<build>`），切换构建不污染旧缓存；本地数据键保持兼容。

## 设计取舍

- 无框架、原生 ES Modules：便于离线审计与长期维护；代价是模块文件多、首包请求数偏多（当前 11.2MB / 579 文件）。
- 无服务器数据库：隐私与零运维；代价是跨设备需手动导出备份，云端同步/社区暂不在范围。
- 默认素材用通用剪影/抽象场景，避免绑定任何既有 IP；演示立绘仅用于发布页展示。
- 规则引擎与 AI 分工明确：程序判定不可被模型覆盖；模型输出需经结构/审计/分段后呈现。
