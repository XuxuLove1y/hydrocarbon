# 烃 / Hydrocarbon

> **无机规则，有机叙事。**  
> 一套 AI 驱动的 TRPG 叙事引擎：角色有持续记忆、自己的日程与想法，会在终端主动找你；规则与结算交给程序，故事交给你和 AI。

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-2f6f77.svg)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-offline--first-2f6f77.svg)](#体验)
[![Live Demo](https://img.shields.io/badge/demo-150.109.232.110.sslip.io-b4864c.svg)](https://150.109.232.110.sslip.io/)

![烃 · 移动版发布页](docs/screenshots/public-landing-430.png)

## 这是什么

**烃（Hydrocarbon）** 是一个运行在浏览器里的 AI TRPG / 互动叙事引擎，手机横屏游玩、可添加到主屏幕离线使用。

它和“打开一个聊天框让 AI 随便写”不同：

- **角色真正有记忆**：发生过的事、说过的话、答应过的约定会沉淀下来，不会聊几轮就忘。
- **角色有自己的生活**：日程、在意的事和状态会随时间推进；角色会在**终端**里主动给你发消息，而不是只等你开口。
- **规则由程序算**：行动卡、检定、时间、物品、状态与因果由代码结算；AI 只写故事与对白，不能顺手改设定。
- **不是 AI 大乱炖**：数值、场景、时间、地点、物品、图鉴与因果由引擎统一记录，叙事按“拍”逐拍呈现，支持自动、快进与续读。
- **剧本是你的**：导入自己的世界书、人物卡与素材（JSON / PNG / ZIP），引擎不内置任何现成 IP 或剧情。
- **本机优先**：存档、图鉴、素材与模型 Key 都存在本机浏览器；断网也能进入标题与继续已有进度（AI 调用需要联网）。

> 当前发布版本：`n202612251633`（PWA 首包约 **11.2MB / 579 文件**）。  
> 公网体验：**https://150.109.232.110.sslip.io/**

## 体验

1. 用 **iPhone Safari** 或 **Android Chrome** 打开 <https://150.109.232.110.sslip.io/>。
2. 竖屏先看发布页；按提示把网页**添加到主屏幕**（iPhone：分享 → 添加到主屏幕；Android：⋮ → 安装应用/添加到主屏幕）。
3. 从主屏幕图标启动，横屏进入。
4. 第一次需要自备：**云端模型 Key**（推荐 DeepSeek 等；只保存在本机浏览器）和**你的世界书/人物卡**（图片素材可跳过）。
5. 首次下载离线资源约 11.2MB；之后断网也能进入标题和续玩。

> 手机横屏第一次进入会很慢吗？公网服务器在首尔、面向大陆线路有限；11.2MB 首包在北京/河北网络实测约 40 秒，属于当前已知限制，详见 [SELF-HOST](docs/SELF-HOST.md)。

### 界面截图

| 发布页（手机） | 实机演示区域 |
| --- | --- |
| ![发布页](docs/screenshots/landing-mobile-430.png) | ![发布页桌面版](docs/screenshots/landing-desktop-1280.png) |

| 安装引导（横屏） | 首次下载进度（MB / 速率） |
| --- | --- |
| ![安装引导](docs/screenshots/install-sheet-landscape-956.png) | ![下载进度](docs/screenshots/cache-progress-430.png) |

截图中的场景与立绘为项目默认示例素材；实际人物与剧情由你导入的世界书/人物卡决定。

## 核心特性

- **AI 驱动 + 规则硬结算**：行动卡/检定/时间/物品/状态/因果由程序判定，AI 负责叙事和对白。
- **记忆、日程与主动消息**：角色记住经历、按日程行动，并在终端主动联系你（具体表现取决于世界书、角色卡与模型）。
- **按拍阅读器**：旁白 / 对白 / 心理逐拍呈现，自动播放、快进、续读、历史回顾。
- **世界书与人物卡导入**：JSON / PNG / ZIP，人物、场景、物品素材自动匹配；可完全跳过图片。
- **完整玩法界面**：行动卡、背包、地图、人物图鉴、终端、商店、存档、设置与用量统计。
- **离线优先 PWA**：Service Worker 预缓存核心与资源；本机 IndexedDB/localStorage 存档；断网可进入标题与续玩。
- **手机横屏优先**：独立移动版 UI，非桌面页面缩放；桌面浏览器可预览发布页，手机端以主屏幕应用方式使用。
- **导入/导出备份**：设置里可导出存档、书库与素材（备份**不含**模型 Key）。

## 适用人群

- 喜欢 TRPG、文字冒险、互动小说，但受限于时间/搭子的人；
- 自己写世界书、人物卡，想让 AI 当叙事引擎而不是“陪聊”的人；
- 在意规则一致性、角色记忆、后果与长期故事的人；
- 愿意自备模型 Key 与剧本、接受“工具不内置 IP”的人。

## 架构与实现

```
apps/mobile/          独立移动版 PWA（HTML/CSS/JS，无框架；发布页/标题/设置/游戏 HUD/阅读器）
apps/importer/        导入工作台（iframe，复用离线引擎做 JSON/PNG/ZIP 解析与人物/场景匹配）
apps/web/offline/     浏览器内离线 API：/api/* 由前端接管，AI 直连模型服务商
apps/web/features/    移动端复用的视觉/场景/终端/图鉴等共享模块
apps/web/assets/      默认场景、通用剪影、物品图标、动作图标、字体（Inter, OFL）
packages/             规则/框架/世界书/人物卡/模型/导入器等纯 JS 模块
tools/                本地构建服务器、移动端构建/封包、媒体压缩脚本
content/ + assets/    默认场景包等构建素材（默认包已随仓库提供；用户内容不入库）
docs/                 架构、自建部署、素材与截图
```

- 没有服务器端数据库、没有账号系统、没有遥测；`/api/*` 的请求由 `boot.js` 接管到浏览器离线 API，模型请求从浏览器直连服务商。
- 存档、图鉴、书库、素材保存在本机 IndexedDB / localStorage；Service Worker 固定 `/sw.js` 负责离线与更新。
- 详见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 本地构建 / 自建部署

### 方式 A：直接部署 Release 静态包（推荐）

从 [Releases](../../releases) 下载最新 `hydrocarbon-mobile-next-*.zip`，解压到任意 HTTPS 静态站点根目录即可。它是纯静态 PWA，不需要 Node 后端；Caddy/Nginx/对象存储均可。

- 当前版本：`n202612251633`（9.3MB zip / 580 文件；SHA-256 `eadbdf19…7b7a5b6`）
- Caddy 最小配置、缓存/HTTPS 注意事项见 [docs/SELF-HOST.md](docs/SELF-HOST.md)。

### 方式 B：从源码构建

要求：Node.js ≥ 20、Python 3（带 Pillow）；如需重新编码 WAV BGM 可装 ffmpeg（仓库已随附压缩好的 m4a，默认不需要）。

```bash
# 1) 启动本地构建服务（提供默认素材包 API，默认 8787）
node tools/server.mjs

# 2) 另开终端构建移动版 PWA（默认请求 127.0.0.1:8787）
node tools/build-mobile-next.mjs
#    可选：MOBILE_BUILD_BASE=http://127.0.0.1:8787  PYTHON=python3

# 3) 封包
node tools/package-mobile-next.mjs
# 产物：dist/hydrocarbon-mobile-next/ 与 dist/hydrocarbon-mobile-next.zip
```

- 本地预览构建产物：`cd dist/hydrocarbon-mobile-next && python -m http.server 8798`（localhost 可直接验证 Service Worker；手机真机需 HTTPS）。
- 默认场景包位于 `assets/custom/visual-assets/scene-package/`（WebP，约 1.9MB）与 `content/custom/visual-assets/scene-package.json`；默认物品/立绘由 `apps/web/assets/item-icons`、`stage-fallbacks` 生成。
- 源码构建产物与线上 Release 的素材压缩/文件数可能略有差异（Release 以线上 `n202612251633` 为准）。

## 隐私与数据

- **模型 Key**：只保存在你的浏览器（localStorage/IndexedDB），仅用于向你所选模型服务商发请求；不经过本项目服务器。
- **书库、人物卡、素材、存档、图鉴**：全部保存在本机浏览器；不会上传到本仓库的服务器。
- **导出备份**：设置 → 导出存档备份；备份**不包含模型 Key**。
- **无统计/无广告/无账号**；公网服务器只提供静态文件。
- 换设备、换浏览器或清除站点数据可能读不到原数据，请先导出备份；备份请妥善保管（可能包含你的剧情与角色内容）。

## 已知限制

- 仅在**手机横屏**下完整游玩；竖屏进入会先看到发布页或旋转提示。
- 需要自备模型 Key 与剧本；**不内置剧情/角色/IP**，AI 输出质量依赖模型与提示词。
- PWA 添加到主屏幕，**不是** App Store/应用商店原生应用；不同系统“主屏幕应用”与浏览器数据互通行为不同。
- 离线可进入标题、继续已有进度；**AI 调用需要联网**；首次未缓存的资源需联网加载。
- 当前公网服务器位于首尔，面向中国大陆的跨境下载速度不稳定（约 40s 左右完成 11.2MB 首包）；自建建议使用更近线路或 CDN。
- 暂无云同步、多端同步、联机、语音朗读、公开社区/创意工坊；Roadmap 见 Issues。
- 默认场景/立绘/物品图标与演示立绘的授权说明见 [docs/ASSETS.md](docs/ASSETS.md)。

## 致谢与素材

- 默认场景、通用剪影、物品图标：项目内置素材（制作/生成流程见 `tools/` 与 [docs/ASSETS.md](docs/ASSETS.md)）。
- 发布页演示立绘：项目作者提供，用于展示界面与动效；不代表任何既有作品/角色。
- 字体：Inter（SIL Open Font License）；移动端中文使用系统字体（不随包分发 Noto Sans SC）；授权文本见 `apps/web/assets/fonts/`。
- 内置 BGM：项目合成/制作，用于离线氛围（6 首，m4a）。
- 发布页视觉与文案基础由豆包（Doubao）v2 设计稿 + 项目作者润色；设计源见 `docs/design/`（如包含）。
- 感谢所有开源工具与社区。

## 免责声明

本项目与任何既有游戏、动漫、小说、角色或组织无关联；不包含、不提供任何第三方 IP 的角色、立绘、剧情或素材。用户导入的内容由用户自行确保权利；AI 生成内容可能不准确或不合预期，请自行判断。软件按“现状”提供，不附带任何明示或暗示担保。

## 许可证

代码以 **GNU Affero General Public License v3.0（AGPL-3.0）** 发布，见 [LICENSE](LICENSE)。  
如果你修改并作为网络服务提供本软件，需按 AGPL-3.0 向用户提供对应源码。素材/字体/演示立绘的授权见 [docs/ASSETS.md](docs/ASSETS.md)；用户导入内容不在此许可范围内。

## 参与

- Bug / 功能建议：GitHub Issues（附构建号、设备、复现步骤；勿粘贴 API Key 或个人存档）
- 安全漏洞：请按 [SECURITY.md](SECURITY.md) 私下报告
- 贡献指南：[CONTRIBUTING.md](CONTRIBUTING.md)
- 如果这个方向对你有用，欢迎 Star、试用并反馈；有真实体验/问题比“看起来不错”更有帮助。

---

### English summary

**Hydrocarbon (烃)** is an AI-driven TRPG narrative engine delivered as a local-first, landscape mobile PWA. Characters keep persistent memories, own schedules and agendas, and proactively message you in the in-game terminal instead of only reacting. Rules, checks, time, items and consequences are settled by a deterministic engine, while the LLM handles narrative and dialogue. Bring your own model key and worldbook/character cards (JSON/PNG/ZIP); saves, codex, assets and keys stay in your browser. Code is licensed AGPL-3.0; no third-party IP, story or character assets are bundled. Live demo: <https://150.109.232.110.sslip.io/>.
